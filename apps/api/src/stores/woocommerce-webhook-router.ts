import {
  decryptSecretText,
  parsePriceToMinor,
  verifyWooCommerceWebhookHmac,
} from "@pakcommerce/integrations/stores";
import express, { Router } from "express";

import { createApiSupabaseAdminClient } from "../lib/supabase.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function untyped(client: unknown): any {
  return client;
}

function normalizeOriginUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Public WooCommerce webhook receiver — mounted BEFORE `express.json()` so
 * `X-WC-Webhook-Signature` is verified over the exact raw request bytes
 * using each store's own encrypted `webhook_secret_enc` (SEC-03).
 */
export function createWooCommerceWebhookRouter(): Router {
  const router = Router();

  router.post(
    "/",
    express.raw({ type: ["application/json", "application/x-www-form-urlencoded"], limit: "2mb" }),
    async (request, response) => {
      const rawBody = Buffer.isBuffer(request.body)
        ? request.body
        : Buffer.from(typeof request.body === "string" ? request.body : "", "utf8");

      const contentType = request.get("Content-Type") ?? "";
      // WooCommerce sends an unsigned form-encoded ping (`webhook_id=...`) right after registration.
      if (
        contentType.includes("application/x-www-form-urlencoded") &&
        rawBody.toString("utf8").startsWith("webhook_id=")
      ) {
        response.status(200).json({ ok: true, ping: true });
        return;
      }

      const sourceUrl = normalizeOriginUrl(request.get("X-WC-Webhook-Source"));
      const topic = request.get("X-WC-Webhook-Topic")?.trim() || "unknown";
      const deliveryId = request.get("X-WC-Webhook-Delivery-ID")?.trim() || null;
      const signature = request.get("X-WC-Webhook-Signature");

      if (!sourceUrl || !deliveryId || !signature) {
        response.status(400).json({ error: "Missing required WooCommerce webhook headers." });
        return;
      }

      const admin = createApiSupabaseAdminClient();
      const { data: stores } = await untyped(admin)
        .from("connected_stores")
        .select("id, workspace_id, seller_id, store_url, order_count, webhook_secret_enc")
        .eq("provider", "woocommerce")
        .ilike("store_url", `${sourceUrl}%`);

      const storeRows = (stores ?? []) as Array<{
        id: string;
        workspace_id: string;
        seller_id: string;
        store_url: string;
        order_count: number;
        webhook_secret_enc: string | null;
      }>;

      const matched = storeRows.find((store) => {
        if (!store.webhook_secret_enc) return false;
        try {
          const secret = decryptSecretText(store.webhook_secret_enc);
          return verifyWooCommerceWebhookHmac(rawBody, signature, secret);
        } catch {
          return false;
        }
      });

      if (!matched) {
        response.status(401).json({ error: "Invalid WooCommerce webhook signature." });
        return;
      }

      let payload: Record<string, unknown> = {};
      try {
        payload =
          rawBody.length > 0
            ? (JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>)
            : {};
      } catch {
        response.status(400).json({ error: "Malformed JSON webhook payload." });
        return;
      }

      // Deduplicate by (provider, event_id).
      const { error: dedupeErr } = await untyped(admin).from("webhook_events").insert({
        provider: "woocommerce",
        event_id: deliveryId,
        topic,
        shop_domain: new URL(matched.store_url).hostname,
        payload,
      });

      if (dedupeErr) {
        if (dedupeErr.code === "23505") {
          response.status(200).json({ ok: true, duplicate: true });
          return;
        }
        console.error("[woocommerce-webhook] Failed to persist event:", dedupeErr);
        response.status(500).json({ error: "Failed to record webhook event." });
        return;
      }

      try {
        const nowIso = new Date().toISOString();
        if (topic === "order.created") {
          await untyped(admin)
            .from("connected_stores")
            .update({
              order_count: (matched.order_count ?? 0) + 1,
              updated_at: nowIso,
            })
            .eq("id", matched.id);
        } else if (topic === "product.updated" && payload.id !== undefined) {
          const extProductId = String(payload.id);
          const { data: links } = await untyped(admin)
            .from("product_external_links")
            .select("product_id, variant_id")
            .eq("store_id", matched.id)
            .eq("external_product_id", extProductId);

          const linkList = (links ?? []) as Array<{ product_id: string; variant_id: string }>;
          if (linkList.length > 0) {
            const productId = linkList[0]!.product_id;
            const rawStatus = String(payload.status ?? "").toLowerCase();
            const status =
              rawStatus === "publish" ? "active" : rawStatus === "trash" ? "archived" : "draft";

            if (typeof payload.name === "string" && payload.name.trim()) {
              await untyped(admin)
                .from("products")
                .update({ title: payload.name.trim(), status })
                .eq("id", productId)
                .eq("workspace_id", matched.workspace_id);
            }

            if (linkList.length === 1) {
              const variantId = linkList[0]!.variant_id;
              const patch: Record<string, unknown> = {};
              if (payload.price !== undefined && payload.price !== "") {
                patch.price_amount_minor = parsePriceToMinor(String(payload.price));
              }
              if (typeof payload.sku === "string") patch.sku = payload.sku.trim() || null;

              const managesStock = Boolean(payload.manage_stock);
              const nextQty =
                managesStock && typeof payload.stock_quantity === "number"
                  ? Math.max(0, Math.round(payload.stock_quantity))
                  : null;

              if (managesStock && nextQty !== null) {
                const { data: current } = await untyped(admin)
                  .from("product_variants")
                  .select("quantity_on_hand")
                  .eq("id", variantId)
                  .maybeSingle();
                const beforeQty =
                  typeof current?.quantity_on_hand === "number" ? current.quantity_on_hand : 0;

                patch.track_inventory = true;
                patch.quantity_on_hand = nextQty;

                if (beforeQty !== nextQty) {
                  await untyped(admin).from("stock_movements").insert({
                    workspace_id: matched.workspace_id,
                    seller_id: matched.seller_id,
                    product_id: productId,
                    variant_id: variantId,
                    reason: "correction",
                    quantity_delta: nextQty - beforeQty,
                    before_quantity_on_hand: beforeQty,
                    after_quantity_on_hand: nextQty,
                    note: "Product updated on WooCommerce",
                  });
                }
              }

              if (Object.keys(patch).length > 0) {
                await untyped(admin)
                  .from("product_variants")
                  .update(patch)
                  .eq("id", variantId)
                  .eq("workspace_id", matched.workspace_id);
              }
            }
          }
        }
      } catch (error) {
        console.error(`[woocommerce-webhook] Handler warning for ${topic}:`, error);
      }

      response.status(200).json({ ok: true });
    },
  );

  return router;
}
