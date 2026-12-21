import { randomBytes, randomUUID } from "node:crypto";

import type { WooCommerceInstallResponse } from "@pakcommerce/shared";
import {
  buildCredentialHint,
  buildWooCommerceAuthorizeUrl,
  createStoreConnector,
  normalizeHttpsStoreUrl,
  registerWooCommerceWebhooks,
  WOOCOMMERCE_REQUIRED_WEBHOOK_TOPICS,
  type StoreCredentials,
} from "@pakcommerce/integrations/stores";
import type { Request } from "express";

import { NotFoundError, ValidationError } from "../lib/http-errors.js";
import { createApiSupabaseAdminClient } from "../lib/supabase.js";
import type { SellerContext } from "../middleware/seller-context.js";
import { enqueueStoreSync } from "../queue/store-sync-queue.js";
import {
  createStoreCredentialsSecret,
  createVaultSecret,
  deleteVaultSecret,
  updateStoreCredentialsSecret,
  updateVaultSecret,
} from "./credential-vault.js";
import { resolveApiPublicUrl, resolveWebAppUrl } from "./shopify-oauth-service.js";
import { syncStoreProductsByService } from "./store-service.js";

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function untyped(client: unknown): any {
  return client;
}

/**
 * Starts WooCommerce 1-click Application Authentication (`/wc-auth/v1/authorize`).
 * Generates a single-use state nonce bound to (workspace_id, seller_id, store_url)
 * and passes it as `user_id` so the callback can verify ownership securely.
 */
export async function startWooCommerceOAuth(
  auth: SellerContext,
  workspaceId: string,
  rawStoreUrl: string,
  request: Request,
): Promise<WooCommerceInstallResponse> {
  let storeUrl: string;
  try {
    storeUrl = normalizeHttpsStoreUrl(rawStoreUrl);
  } catch (error) {
    throw new ValidationError(
      error instanceof Error ? error.message : "Store URL must be a valid HTTPS address.",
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
  const { error: stateErr } = await untyped(admin).from("woocommerce_oauth_states").insert({
    nonce,
    workspace_id: workspaceId,
    seller_id: auth.sellerId,
    store_url: storeUrl,
    expires_at: expiresAt,
  });
  if (stateErr) throw new Error(stateErr.message, { cause: stateErr });

  const callbackUrl = `${resolveApiPublicUrl(request)}/api/v1/stores/woocommerce/callback`;
  const returnUrl = `${resolveWebAppUrl()}/dashboard/store-sync?woocommerce=connected`;

  const installUrl = buildWooCommerceAuthorizeUrl({
    storeUrl,
    userId: nonce,
    returnUrl,
    callbackUrl,
  });

  return { installUrl, storeUrl };
}

interface WooOAuthStateRow {
  nonce: string;
  workspace_id: string;
  seller_id: string;
  store_url: string;
  expires_at: string;
  used_at: string | null;
}

/**
 * Handles WooCommerce's server-to-server POST callback containing:
 * `{ key_id, user_id, consumer_key, consumer_secret, key_permissions }`.
 *
 * Security & alignment (UC-01, FR-12, DD-14, SEC-03):
 * 1. Atomically consumes single-use `user_id` nonce bound to workspace + seller + store_url.
 * 2. Verifies the generated keys against the live store and enforces PKR-only currency guard.
 * 3. Stores `consumer_key` / `consumer_secret` in Supabase Vault and persists only secret references.
 * 4. Registers webhooks (best-effort) and runs initial product/variant import (with image_url).
 */
export async function completeWooCommerceOAuthCallback(
  body: Record<string, unknown>,
  request: Request,
): Promise<{ storeId: string; storeUrl: string }> {
  const userId = typeof body.user_id === "string" ? body.user_id.trim() : "";
  const consumerKey = typeof body.consumer_key === "string" ? body.consumer_key.trim() : "";
  const consumerSecret =
    typeof body.consumer_secret === "string" ? body.consumer_secret.trim() : "";

  if (!userId || !consumerKey || !consumerSecret) {
    throw new ValidationError(
      "Missing required WooCommerce callback fields (user_id, consumer_key, consumer_secret).",
    );
  }

  const admin = createApiSupabaseAdminClient();
  const nowIso = new Date().toISOString();
  const { data: stateRow, error: consumeErr } = await untyped(admin)
    .from("woocommerce_oauth_states")
    .update({ used_at: nowIso })
    .eq("nonce", userId)
    .is("used_at", null)
    .gt("expires_at", nowIso)
    .select("nonce, workspace_id, seller_id, store_url, expires_at, used_at")
    .maybeSingle();

  if (consumeErr) throw new Error(consumeErr.message, { cause: consumeErr });
  if (!stateRow) {
    throw new ValidationError(
      "Invalid, expired, or already-used WooCommerce authorization state.",
    );
  }

  const verified = stateRow as WooOAuthStateRow;
  const payload: StoreCredentials = {
    provider: "woocommerce",
    credentials: { consumerKey, consumerSecret },
  };
  const connector = createStoreConnector(verified.store_url, payload);
  const info = await connector.verifyConnection().catch((error: unknown) => {
    throw new ValidationError(
      error instanceof Error ? error.message : "Could not verify WooCommerce store credentials.",
    );
  });

  // UC-01 / DD-14: PKR-only guard before activating the connection.
  const storeCurrency = info.currency?.trim().toUpperCase() || null;
  if (storeCurrency && storeCurrency !== "PKR") {
    throw new ValidationError(
      `Only PKR stores are supported right now (this store uses ${storeCurrency}).`,
    );
  }

  const credentialHint = buildCredentialHint(payload);
  const storeName = info.storeName || new URL(verified.store_url).hostname;
  const webhookSecret = randomBytes(24).toString("hex");
  const credentialsSecretName = `store:${verified.workspace_id}:woocommerce:${randomUUID()}:credentials`;
  const webhookSecretName = `store:${verified.workspace_id}:woocommerce:${randomUUID()}:webhook`;

  const { data: existingStore, error: existingErr } = await untyped(admin)
    .from("connected_stores")
    .select("id, credentials_secret_id, webhook_secret_id")
    .eq("workspace_id", verified.workspace_id)
    .eq("provider", "woocommerce")
    .eq("store_url", verified.store_url)
    .maybeSingle();
  if (existingErr) throw new Error(existingErr.message, { cause: existingErr });
  const existing = existingStore as {
    credentials_secret_id: string | null;
    webhook_secret_id: string | null;
  } | null;

  let credentialsSecretId: string;
  const createdSecretIds: string[] = [];
  if (existing?.credentials_secret_id) {
    credentialsSecretId = existing.credentials_secret_id;
    await updateStoreCredentialsSecret(credentialsSecretId, payload, credentialsSecretName);
  } else {
    credentialsSecretId = await createStoreCredentialsSecret(payload, credentialsSecretName);
    createdSecretIds.push(credentialsSecretId);
  }

  let webhookSecretId: string;
  if (existing?.webhook_secret_id) {
    webhookSecretId = existing.webhook_secret_id;
    await updateVaultSecret(webhookSecretId, webhookSecret, webhookSecretName);
  } else {
    webhookSecretId = await createVaultSecret(webhookSecret, webhookSecretName);
    createdSecretIds.push(webhookSecretId);
  }

  const { data: savedStore, error: upsertErr } = await untyped(admin)
    .from("connected_stores")
    .upsert(
      {
        workspace_id: verified.workspace_id,
        seller_id: verified.seller_id,
        provider: "woocommerce",
        name: storeName,
        store_url: verified.store_url,
        status: "connected",
        credentials_secret_id: credentialsSecretId,
        credential_hint: credentialHint,
        webhook_secret_id: webhookSecretId,
        last_sync_error: null,
        updated_at: nowIso,
      },
      { onConflict: "workspace_id,provider,store_url" },
    )
    .select("id")
    .single();

  if (upsertErr) {
    await Promise.all(createdSecretIds.map((id) => deleteVaultSecret(id).catch(() => undefined)));
    throw new Error(upsertErr.message, { cause: upsertErr });
  }
  const storeId = (savedStore as { id: string }).id;

  // Register webhooks best-effort when running on HTTPS.
  const webhookUrl = `${resolveApiPublicUrl(request)}/api/v1/webhooks/woocommerce`;
  if (webhookUrl.startsWith("https://")) {
    const whResult = await registerWooCommerceWebhooks({
      storeUrl: verified.store_url,
      consumerKey,
      consumerSecret,
      callbackUrl: webhookUrl,
      secret: webhookSecret,
      topics: WOOCOMMERCE_REQUIRED_WEBHOOK_TOPICS,
    });
    if (whResult.failed.length > 0) {
      console.warn(
        `[woocommerce-oauth] Webhook registration partial for ${verified.store_url}:`,
        whResult.failed,
      );
    }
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
    console.error(`[woocommerce-oauth] Initial sync failed for ${verified.store_url}:`, error);
  }

  return { storeId, storeUrl: verified.store_url };
}
