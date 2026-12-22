import { createHmac, timingSafeEqual } from "node:crypto";

import { StoreConnectorError } from "./types.js";

export const WOOCOMMERCE_DEFAULT_SCOPE = "read_write";
export const WOOCOMMERCE_REQUIRED_WEBHOOK_TOPICS = [
  "product.created",
  "product.updated",
  "product.deleted",
  "order.created",
] as const;

export function normalizeHttpsStoreUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new StoreConnectorError("Store URL is required.", "invalid_response");
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const cleaned = withScheme.replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new StoreConnectorError("Store URL must be a valid HTTPS address.", "invalid_response");
  }
  if (parsed.protocol !== "https:") {
    throw new StoreConnectorError("WooCommerce store URL must use HTTPS.", "invalid_response");
  }
  return parsed.origin + (parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, ""));
}

/**
 * Builds WooCommerce's 1-click Application Authentication URL (`/wc-auth/v1/authorize`).
 * WooCommerce POSTs the generated `consumer_key` and `consumer_secret` to `callbackUrl`
 * along with `user_id` (our single-use state nonce), then redirects the seller to `returnUrl`.
 */
export function buildWooCommerceAuthorizeUrl(params: {
  storeUrl: string;
  appName?: string;
  scope?: "read" | "write" | "read_write";
  userId: string;
  returnUrl: string;
  callbackUrl: string;
}): string {
  const baseUrl = normalizeHttpsStoreUrl(params.storeUrl);
  const query = new URLSearchParams({
    app_name: params.appName ?? "PakCommerce AI",
    scope: params.scope ?? WOOCOMMERCE_DEFAULT_SCOPE,
    user_id: params.userId,
    return_url: params.returnUrl,
    callback_url: params.callbackUrl,
  });
  return `${baseUrl}/wc-auth/v1/authorize?${query.toString()}`;
}

/** Verifies WooCommerce's `X-WC-Webhook-Signature` header (base64 HMAC-SHA256 over raw body). */
export function verifyWooCommerceWebhookHmac(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  webhookSecret: string,
): boolean {
  if (!signatureHeader || !webhookSecret) return false;
  const expected = createHmac("sha256", webhookSecret).update(rawBody).digest("base64");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signatureHeader.trim(), "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** Registers WooCommerce webhooks idempotently; returns registered and failed topics. */
export async function registerWooCommerceWebhooks(params: {
  storeUrl: string;
  consumerKey: string;
  consumerSecret: string;
  callbackUrl: string;
  secret?: string;
  topics?: readonly string[];
  fetchImpl?: typeof fetch;
}): Promise<{ registered: string[]; failed: Array<{ topic: string; reason: string }> }> {
  const baseUrl = normalizeHttpsStoreUrl(params.storeUrl);
  const authHeader = `Basic ${Buffer.from(
    `${params.consumerKey}:${params.consumerSecret}`,
    "utf8",
  ).toString("base64")}`;
  const topics = params.topics ?? WOOCOMMERCE_REQUIRED_WEBHOOK_TOPICS;
  const fetchImpl = params.fetchImpl ?? fetch;

  const registered: string[] = [];
  const failed: Array<{ topic: string; reason: string }> = [];

  for (const topic of topics) {
    try {
      const response = await fetchImpl(`${baseUrl}/wp-json/wc/v3/webhooks`, {
        method: "POST",
        headers: {
          Authorization: authHeader,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          name: `PakCommerce AI (${topic})`,
          topic,
          delivery_url: params.callbackUrl,
          ...(params.secret ? { secret: params.secret } : {}),
        }),
        signal: AbortSignal.timeout(15_000),
      });

      if (response.ok) {
        registered.push(topic);
      } else {
        failed.push({ topic, reason: `HTTP ${response.status}` });
      }
    } catch (error) {
      failed.push({
        topic,
        reason: error instanceof Error ? error.message : "Network error",
      });
    }
  }

  return { registered, failed };
}
