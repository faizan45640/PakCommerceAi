import { verifyShopifyWebhookHmac } from "@pakcommerce/integrations/stores";
import express, { Router } from "express";

import { createApiSupabaseAdminClient } from "../lib/supabase.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function untyped(client: unknown): any {
  return client;
}

/**
 * Public Shopify webhook receiver — mounted BEFORE `express.json()` so
 * `X-Shopify-Hmac-Sha256` is verified over the exact raw request bytes.
 */
export function createShopifyWebhookRouter(): Router {
  const router = Router();

  router.post(
    "/",
    express.raw({ type: "application/json", limit: "2mb" }),
    async (request, response) => {
      const clientSecret = process.env.SHOPIFY_CLIENT_SECRET?.trim() || "";
      if (!clientSecret) {
        response.status(503).json({ error: "Shopify webhook secret is not configured." });
        return;
      }

      const rawBody = Buffer.isBuffer(request.body)
        ? request.body
        : Buffer.from(typeof request.body === "string" ? request.body : "", "utf8");
      const hmacHeader = request.get("X-Shopify-Hmac-Sha256");

      if (!verifyShopifyWebhookHmac(rawBody, hmacHeader, clientSecret)) {
        response.status(401).json({ error: "Invalid Shopify webhook HMAC signature." });
        return;
      }

      const topic = request.get("X-Shopify-Topic")?.trim() || "unknown";
      const shopDomain = request.get("X-Shopify-Shop-Domain")?.trim().toLowerCase() || null;
      const eventId =
        request.get("X-Shopify-Event-Id")?.trim() ||
        request.get("X-Shopify-Webhook-Id")?.trim() ||
        null;

      if (!eventId) {
        response.status(400).json({ error: "Missing Shopify event ID header." });
        return;
      }

      let payload: Record<string, unknown> = {};
      try {
        payload = rawBody.length > 0 ? (JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>) : {};
      } catch {
        response.status(400).json({ error: "Malformed JSON webhook payload." });
        return;
      }

      const admin = createApiSupabaseAdminClient();

      // Deduplicate by (provider, event_id).
      const { error: dedupeErr } = await untyped(admin).from("webhook_events").insert({
        provider: "shopify",
        event_id: eventId,
        topic,
        shop_domain: shopDomain,
        payload,
      });

      if (dedupeErr) {
        if (dedupeErr.code === "23505") {
          response.status(200).json({ ok: true, duplicate: true });
          return;
        }
        console.error("[shopify-webhook] Failed to persist event:", dedupeErr);
        response.status(500).json({ error: "Failed to record webhook event." });
        return;
      }

      // Acknowledge quickly and perform lightweight linked-store updates.
      try {
        if (shopDomain) {
          const storeUrl = `https://${shopDomain}`;
          const { data: stores } = await untyped(admin)
            .from("connected_stores")
            .select("id, workspace_id, order_count")
            .eq("provider", "shopify")
            .eq("store_url", storeUrl);

          const storeRows = (stores ?? []) as Array<{
            id: string;
            workspace_id: string;
            order_count: number;
          }>;

          for (const store of storeRows) {
            if (topic === "orders/create") {
              await untyped(admin)
                .from("connected_stores")
                .update({
                  order_count: (store.order_count ?? 0) + 1,
                  updated_at: new Date().toISOString(),
                })
                .eq("id", store.id);
            } else if (topic === "products/update" && payload.id !== undefined) {
              const extProductId = String(payload.id);
              const { data: link } = await untyped(admin)
                .from("product_external_links")
                .select("product_id")
                .eq("store_id", store.id)
                .eq("external_product_id", extProductId)
                .limit(1)
                .maybeSingle();

              if (link?.product_id && typeof payload.title === "string") {
                const rawStatus = String(payload.status ?? "").toLowerCase();
                const status =
                  rawStatus === "active"
                    ? "active"
                    : rawStatus === "archived"
                      ? "archived"
                      : "draft";
                await untyped(admin)
                  .from("products")
                  .update({ title: payload.title, status })
                  .eq("id", link.product_id)
                  .eq("workspace_id", store.workspace_id);
              }
            }
          }
        }
      } catch (error) {
        console.error(`[shopify-webhook] Handler warning for ${topic}:`, error);
      }

      response.status(200).json({ ok: true });
    },
  );

  return router;
}
