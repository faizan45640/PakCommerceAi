import { createHmac, timingSafeEqual } from "node:crypto";

import type { ShopifyCredentials } from "@pakcommerce/shared";

import { StoreConnectorError } from "./types.js";

export const SHOPIFY_DEFAULT_API_VERSION = "2026-01";
export const SHOPIFY_DEFAULT_SCOPES = "read_products,write_products,read_inventory,write_inventory,read_locations,read_orders";
export const SHOPIFY_REQUIRED_WEBHOOK_TOPICS = [
  "inventory_levels/update",
  "orders/create",
  "products/create",
  "products/update",
  "products/delete",
] as const;

export type ShopifyWebhookTopic = (typeof SHOPIFY_REQUIRED_WEBHOOK_TOPICS)[number];

export interface ShopifyOAuthConfig {
  clientId: string;
  clientSecret: string;
}

interface ShopifyTokenResponse {
  access_token?: string;
  scope?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
}

const SHOP_DOMAIN_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

/** Normalizes and validates a `*.myshopify.com` domain strictly. */
export function normalizeShopifyShopDomain(raw: string): string {
  const domain = raw
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "")
    .toLowerCase();
  if (!SHOP_DOMAIN_RE.test(domain)) {
    throw new StoreConnectorError(
      "Shop domain must match *.myshopify.com.",
      "invalid_response",
    );
  }
  return domain;
}

function timingSafeHexEqual(expectedHex: string, receivedHex: string): boolean {
  const a = Buffer.from(expectedHex.toLowerCase(), "utf8");
  const b = Buffer.from(receivedHex.toLowerCase(), "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** Verifies Shopify's OAuth callback `hmac` query signature using `SHOPIFY_CLIENT_SECRET`. */
export function verifyShopifyOAuthHmac(
  query: Record<string, string | string[] | undefined>,
  clientSecret: string,
): boolean {
  const rawHmac = query.hmac;
  const receivedHmac = Array.isArray(rawHmac) ? rawHmac[0] : rawHmac;
  if (!receivedHmac || !clientSecret) return false;

  const message = Object.keys(query)
    .filter((key) => key !== "hmac" && key !== "signature")
    .sort()
    .map((key) => {
      const value = query[key];
      const normalized = Array.isArray(value) ? value.join(",") : (value ?? "");
      return `${key}=${normalized}`;
    })
    .join("&");

  const digest = createHmac("sha256", clientSecret).update(message, "utf8").digest("hex");
  return timingSafeHexEqual(digest, receivedHmac);
}

/** Verifies Shopify's `X-Shopify-Hmac-Sha256` webhook signature over the exact raw request bytes. */
export function verifyShopifyWebhookHmac(
  rawBody: Buffer,
  hmacHeader: string | undefined,
  clientSecret: string,
): boolean {
  if (!hmacHeader || !clientSecret) return false;
  const expected = createHmac("sha256", clientSecret).update(rawBody).digest("base64");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(hmacHeader.trim(), "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function buildShopifyAuthorizeUrl(params: {
  shop: string;
  clientId: string;
  redirectUri: string;
  state: string;
  scopes?: string;
}): string {
  const shop = normalizeShopifyShopDomain(params.shop);
  const handle = shop.replace(/\.myshopify\.com$/, "");
  const query = new URLSearchParams({
    client_id: params.clientId,
    scope: params.scopes ?? SHOPIFY_DEFAULT_SCOPES,
    redirect_uri: params.redirectUri,
    state: params.state,
  });
  // Direct admin.shopify.com URL avoids the extra *.myshopify.com 302 hop that can stall in Firefox.
  return `https://admin.shopify.com/store/${handle}/oauth/authorize?${query.toString()}`;
}

function toShopifyCredentials(
  data: ShopifyTokenResponse,
  grantType: ShopifyCredentials["grantType"],
  apiVersion: string,
  previousRefreshToken?: string | null,
): ShopifyCredentials {
  if (!data.access_token || data.access_token.length < 8) {
    throw new StoreConnectorError(
      "Shopify did not return a valid access token.",
      "invalid_response",
    );
  }
  const expiresAt =
    typeof data.expires_in === "number" && data.expires_in > 0
      ? new Date(Date.now() + data.expires_in * 1000).toISOString()
      : null;

  return {
    accessToken: data.access_token,
    apiVersion,
    refreshToken: data.refresh_token ?? previousRefreshToken ?? null,
    expiresAt,
    grantType,
    scopes: data.scope ?? null,
  };
}

async function postTokenEndpoint(
  shop: string,
  body: Record<string, string>,
  fetchImpl: typeof fetch,
): Promise<ShopifyTokenResponse> {
  const normalizedShop = normalizeShopifyShopDomain(shop);
  let response: Response;
  try {
    response = await fetchImpl(`https://${normalizedShop}/admin/oauth/access_token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams(body).toString(),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    throw new StoreConnectorError(
      "Could not reach Shopify OAuth token endpoint.",
      "unreachable",
      undefined,
      { cause: error },
    );
  }

  if (response.status === 401 || response.status === 403) {
    throw new StoreConnectorError(
      "Shopify rejected the OAuth credentials or authorization code.",
      "auth_failed",
      response.status,
    );
  }
  if (!response.ok) {
    throw new StoreConnectorError(
      `Shopify token exchange failed (HTTP ${response.status}).`,
      "invalid_response",
      response.status,
    );
  }
  return (await response.json()) as ShopifyTokenResponse;
}

/** Exchanges an OAuth authorization `code` for a (possibly expiring) Shopify Admin token. */
export async function exchangeShopifyCodeForToken(params: {
  shop: string;
  clientId: string;
  clientSecret: string;
  code: string;
  apiVersion?: string;
  fetchImpl?: typeof fetch;
}): Promise<ShopifyCredentials> {
  const data = await postTokenEndpoint(
    params.shop,
    {
      client_id: params.clientId,
      client_secret: params.clientSecret,
      code: params.code,
    },
    params.fetchImpl ?? fetch,
  );
  return toShopifyCredentials(data, "oauth", params.apiVersion ?? SHOPIFY_DEFAULT_API_VERSION);
}

/** Refreshes a 2026 expiring Shopify access token using its stored `refresh_token`. */
export async function refreshShopifyToken(params: {
  shop: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  apiVersion?: string;
  fetchImpl?: typeof fetch;
}): Promise<ShopifyCredentials> {
  const data = await postTokenEndpoint(
    params.shop,
    {
      client_id: params.clientId,
      client_secret: params.clientSecret,
      grant_type: "refresh_token",
      refresh_token: params.refreshToken,
    },
    params.fetchImpl ?? fetch,
  );
  return toShopifyCredentials(
    data,
    "oauth",
    params.apiVersion ?? SHOPIFY_DEFAULT_API_VERSION,
    params.refreshToken,
  );
}

/** Requests a short-lived token using Shopify's `client_credentials` grant (dev org stores). */
export async function requestShopifyClientCredentialsToken(params: {
  shop: string;
  clientId: string;
  clientSecret: string;
  apiVersion?: string;
  fetchImpl?: typeof fetch;
}): Promise<ShopifyCredentials> {
  const data = await postTokenEndpoint(
    params.shop,
    {
      client_id: params.clientId,
      client_secret: params.clientSecret,
      grant_type: "client_credentials",
    },
    params.fetchImpl ?? fetch,
  );
  return toShopifyCredentials(
    data,
    "client_credentials",
    params.apiVersion ?? SHOPIFY_DEFAULT_API_VERSION,
  );
}

/** Registers required Shopify webhooks idempotently; returns registered and failed topics. */
export async function registerShopifyWebhooks(params: {
  storeUrl: string;
  accessToken: string;
  apiVersion?: string;
  callbackUrl: string;
  topics?: readonly string[];
  fetchImpl?: typeof fetch;
}): Promise<{ registered: string[]; failed: Array<{ topic: string; reason: string }> }> {
  const baseUrl = params.storeUrl.replace(/\/+$/, "");
  const version = params.apiVersion ?? SHOPIFY_DEFAULT_API_VERSION;
  const topics = params.topics ?? SHOPIFY_REQUIRED_WEBHOOK_TOPICS;
  const fetchImpl = params.fetchImpl ?? fetch;

  const registered: string[] = [];
  const failed: Array<{ topic: string; reason: string }> = [];

  for (const topic of topics) {
    try {
      const response = await fetchImpl(`${baseUrl}/admin/api/${version}/webhooks.json`, {
        method: "POST",
        headers: {
          "X-Shopify-Access-Token": params.accessToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          webhook: {
            topic,
            address: params.callbackUrl,
            format: "json",
          },
        }),
        signal: AbortSignal.timeout(15_000),
      });

      if (response.ok) {
        registered.push(topic);
        continue;
      }
      // Shopify returns 422 when the exact topic+address webhook already exists.
      if (response.status === 422) {
        const text = await response.text().catch(() => "");
        if (/already been taken/i.test(text)) {
          registered.push(topic);
          continue;
        }
        failed.push({ topic, reason: text.slice(0, 200) || "HTTP 422" });
        continue;
      }
      failed.push({ topic, reason: `HTTP ${response.status}` });
    } catch (error) {
      failed.push({
        topic,
        reason: error instanceof Error ? error.message : "Network error",
      });
    }
  }

  return { registered, failed };
}
