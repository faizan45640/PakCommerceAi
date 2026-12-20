import { randomBytes, randomUUID } from "node:crypto";

import type { ShopifyInstallResponse } from "@pakcommerce/shared";
import {
  buildCredentialHint,
  buildShopifyAuthorizeUrl,
  createStoreConnector,
  exchangeShopifyCodeForToken,
  normalizeShopifyShopDomain,
  registerShopifyWebhooks,
  requestShopifyClientCredentialsToken,
  SHOPIFY_DEFAULT_API_VERSION,
  SHOPIFY_REQUIRED_WEBHOOK_TOPICS,
  StoreConnectorError,
  verifyShopifyOAuthHmac,
  type StoreCredentials,
} from "@pakcommerce/integrations/stores";
import type { Request } from "express";

import { NotFoundError, ValidationError } from "../lib/http-errors.js";
import { createApiSupabaseAdminClient } from "../lib/supabase.js";
import type { SellerContext } from "../middleware/seller-context.js";
import { enqueueStoreSync } from "../queue/store-sync-queue.js";
import {
  createStoreCredentialsSecret,
  deleteVaultSecret,
  updateStoreCredentialsSecret,
} from "./credential-vault.js";
import { syncStoreProductsByService } from "./store-service.js";

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function untyped(client: unknown): any {
  return client;
}

export function getShopifyOAuthEnv(): { clientId: string; clientSecret: string } {
  const clientId = process.env.SHOPIFY_CLIENT_ID?.trim() || "";
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET?.trim() || "";
  if (!clientId || !clientSecret) {
    throw new ValidationError(
      "Shopify OAuth is not configured on this server (missing SHOPIFY_CLIENT_ID or SHOPIFY_CLIENT_SECRET).",
    );
  }
  return { clientId, clientSecret };
}

export function resolveApiPublicUrl(request?: Request): string {
  const configured =
    process.env.API_PUBLIC_URL?.trim() || process.env.RENDER_EXTERNAL_URL?.trim() || "";
  if (configured) return configured.replace(/\/+$/, "");

  if (request) {
    const proto =
      (request.headers["x-forwarded-proto"] as string | undefined)?.split(",")[0]?.trim() ||
      request.protocol ||
      "http";
    const host =
      (request.headers["x-forwarded-host"] as string | undefined)?.split(",")[0]?.trim() ||
      request.get("host") ||
      "localhost:4000";
    return `${proto}://${host}`;
  }

  return "http://localhost:4000";
}

export function resolveWebAppUrl(): string {
  const appUrl = process.env.APP_URL?.trim() || "http://localhost:3000";
  return appUrl.split(",")[0]!.trim().replace(/\/+$/, "");
}

/**
 * Starts Shopify 1-click OAuth for the authenticated seller's workspace.
 * Generates a single-use state nonce persisted in Postgres (bound to workspace + seller + shop).
 */
export async function startShopifyOAuth(
  auth: SellerContext,
  workspaceId: string,
  rawShop: string,
  request: Request,
): Promise<ShopifyInstallResponse> {
  const { clientId } = getShopifyOAuthEnv();

  let shop: string;
  try {
    shop = normalizeShopifyShopDomain(rawShop);
  } catch (error) {
    throw new ValidationError(
      error instanceof Error ? error.message : "Shop must be a valid *.myshopify.com domain.",
    );
  }

  // Enforce workspace ownership via RLS before issuing an OAuth state nonce.
  const { data: workspace, error: wsError } = await auth.db
    .from("workspaces")
    .select("id")
    .eq("id", workspaceId)
    .maybeSingle();
  if (wsError) throw new Error(wsError.message, { cause: wsError });
  if (!workspace) throw new NotFoundError("Workspace not found.");

  const nonce = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + OAUTH_STATE_TTL_MS).toISOString();

  const admin = createApiSupabaseAdminClient();
  const { error: stateErr } = await untyped(admin).from("shopify_oauth_states").insert({
    nonce,
    workspace_id: workspaceId,
    seller_id: auth.sellerId,
    shop,
    expires_at: expiresAt,
  });
  if (stateErr) throw new Error(stateErr.message, { cause: stateErr });

  const redirectUri = `${resolveApiPublicUrl(request)}/api/v1/stores/shopify/callback`;
  const installUrl = buildShopifyAuthorizeUrl({
    shop,
    clientId,
    redirectUri,
    state: nonce,
  });

  return { installUrl, shop };
}

interface OAuthStateRow {
  nonce: string;
  workspace_id: string;
  seller_id: string;
  shop: string;
  expires_at: string;
  used_at: string | null;
}

/**
 * Handles Shopify's OAuth callback:
 * 1. Validates shop domain (*.myshopify.com), state nonce, and HMAC query signature.
 * 2. Exchanges `code` for an expiring 2026 Shopify token (`access_token`, `refresh_token`, `expires_at`).
 * 3. Enforces PKR-only currency guard (UC-01 / DD-14) before activating the connection.
 * 4. Encrypts credentials and upserts `connected_stores`.
 * 5. Registers required webhooks and runs initial product/variant import (including image_url).
 */
export async function completeShopifyOAuthCallback(
  rawQuery: Record<string, unknown>,
  request: Request,
): Promise<{ storeId: string; shop: string; webhooksRegistered: string[] }> {
  const { clientId, clientSecret } = getShopifyOAuthEnv();

  const query: Record<string, string | string[] | undefined> = {};
  for (const [key, value] of Object.entries(rawQuery)) {
    if (typeof value === "string") query[key] = value;
    else if (Array.isArray(value)) query[key] = value.filter((v): v is string => typeof v === "string");
  }

  const rawShop = typeof query.shop === "string" ? query.shop : "";
  const code = typeof query.code === "string" ? query.code : "";
  const state = typeof query.state === "string" ? query.state : "";

  if (!rawShop || !code || !state) {
    throw new ValidationError("Missing required Shopify OAuth parameters (shop, code, state).");
  }

  let shop: string;
  try {
    shop = normalizeShopifyShopDomain(rawShop);
  } catch {
    throw new ValidationError("Invalid Shopify shop domain. Must match *.myshopify.com.");
  }

  if (!verifyShopifyOAuthHmac(query, clientSecret)) {
    throw new ValidationError("Invalid Shopify HMAC signature. OAuth callback rejected.");
  }

  // Atomically consume single-use state nonce bound to workspace + seller + shop.
  const admin = createApiSupabaseAdminClient();
  const nowIso = new Date().toISOString();
  const { data: stateRow, error: consumeErr } = await untyped(admin)
    .from("shopify_oauth_states")
    .update({ used_at: nowIso })
    .eq("nonce", state)
    .eq("shop", shop)
    .is("used_at", null)
    .gt("expires_at", nowIso)
    .select("nonce, workspace_id, seller_id, shop, expires_at, used_at")
    .maybeSingle();

  if (consumeErr) throw new Error(consumeErr.message, { cause: consumeErr });
  if (!stateRow) {
    throw new ValidationError("Invalid, expired, or already-used OAuth state. Please try connecting again.");
  }

  const verified = stateRow as OAuthStateRow;
  const storeUrl = `https://${shop}`;

  let credentials;
  try {
    credentials = await exchangeShopifyCodeForToken({
      shop,
      clientId,
      clientSecret,
      code,
      apiVersion: SHOPIFY_DEFAULT_API_VERSION,
    });
  } catch (error) {
    if (error instanceof StoreConnectorError) {
      throw new ValidationError(error.message);
    }
    throw error;
  }

  let payload: StoreCredentials = { provider: "shopify", credentials };
  let connector = createStoreConnector(storeUrl, payload);
  let info;
  try {
    info = await connector.verifyConnection();
  } catch (error) {
    // 2026 Dev Dashboard fallback: if the exchanged code token is rejected (401/403),
    // try client_credentials for same-org dev stores before failing.
    if (error instanceof StoreConnectorError && error.code === "auth_failed") {
      try {
        credentials = await requestShopifyClientCredentialsToken({
          shop,
          clientId,
          clientSecret,
          apiVersion: SHOPIFY_DEFAULT_API_VERSION,
        });
        payload = { provider: "shopify", credentials };
        connector = createStoreConnector(storeUrl, payload);
        info = await connector.verifyConnection();
      } catch {
        throw new ValidationError(error.message);
      }
    } else {
      throw new ValidationError(
        error instanceof Error ? error.message : "Could not verify Shopify store details.",
      );
    }
  }

  // UC-01 / DD-14: PKR-only guard before activating the connection.
  const storeCurrency = info.currency?.trim().toUpperCase() || null;
  if (storeCurrency && storeCurrency !== "PKR") {
    throw new ValidationError(
      `Only PKR stores are supported right now (this store uses ${storeCurrency}).`,
    );
  }

  const credentialHint = buildCredentialHint(payload);
  const storeName = info.storeName || shop;
  const secretName = `store:${verified.workspace_id}:shopify:${randomUUID()}:credentials`;

  const { data: existingStore, error: existingErr } = await untyped(admin)
    .from("connected_stores")
    .select("id, credentials_secret_id")
    .eq("workspace_id", verified.workspace_id)
    .eq("provider", "shopify")
    .eq("store_url", storeUrl)
    .maybeSingle();
  if (existingErr) throw new Error(existingErr.message, { cause: existingErr });

  const existingSecretId =
    ((existingStore as { credentials_secret_id: string | null } | null)?.credentials_secret_id) ??
    null;
  let credentialsSecretId: string;
  let createdSecret = false;
  if (existingSecretId) {
    credentialsSecretId = existingSecretId;
    await updateStoreCredentialsSecret(credentialsSecretId, payload, secretName);
  } else {
    credentialsSecretId = await createStoreCredentialsSecret(payload, secretName);
    createdSecret = true;
  }

  const { data: savedStore, error: upsertErr } = await untyped(admin)
    .from("connected_stores")
    .upsert(
      {
        workspace_id: verified.workspace_id,
        seller_id: verified.seller_id,
        provider: "shopify",
        name: storeName,
        store_url: storeUrl,
        status: "connected",
        credentials_secret_id: credentialsSecretId,
        credential_hint: credentialHint,
        last_sync_error: null,
        updated_at: nowIso,
      },
      { onConflict: "workspace_id,provider,store_url" },
    )
    .select("id")
    .single();

  if (upsertErr) {
    if (createdSecret) await deleteVaultSecret(credentialsSecretId).catch(() => undefined);
    throw new Error(upsertErr.message, { cause: upsertErr });
  }
  const storeId = (savedStore as { id: string }).id;

  // Register webhooks (best-effort; Shopify requires HTTPS so localhost HTTP may skip cleanly).
  let webhooksRegistered: string[] = [];
  const webhookUrl = `${resolveApiPublicUrl(request)}/api/v1/webhooks/shopify`;
  if (webhookUrl.startsWith("https://")) {
    const whResult = await registerShopifyWebhooks({
      storeUrl,
      accessToken: credentials.accessToken,
      apiVersion: credentials.apiVersion,
      callbackUrl: webhookUrl,
      topics: SHOPIFY_REQUIRED_WEBHOOK_TOPICS,
    });
    webhooksRegistered = whResult.registered;
    if (whResult.failed.length > 0) {
      console.warn(
        `[shopify-oauth] Webhook registration partial for ${shop}:`,
        whResult.failed,
      );
    }
  } else {
    console.warn(`[shopify-oauth] Skipping webhook registration for non-HTTPS URL: ${webhookUrl}`);
  }

  // Enqueue initial product/variant import on BullMQ when Redis is configured, else run inline.
  try {
    const queued = await enqueueStoreSync({
      storeId,
      workspaceId: verified.workspace_id,
      sellerId: verified.seller_id,
      triggeredBy: "oauth",
    });
    if (!queued.queued) {
      await syncStoreProductsByService(storeId, verified.workspace_id, verified.seller_id);
    }
  } catch (error) {
    console.error(`[shopify-oauth] Initial sync failed for ${shop}:`, error);
  }

  return { storeId, shop, webhooksRegistered };
}
