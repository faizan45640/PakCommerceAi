import { parsePriceToMinor, verifyShopifyWebhookHmac } from "@pakcommerce/integrations/stores";
import express, { Router } from "express";

import { createApiSupabaseAdminClient } from "../lib/supabase.js";
import { importExternalOrder, mapShopifyOrderPayload } from "./external-order-import.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function untyped(client: unknown): any {
  return client;
}

async function applyVariantStockUpdate(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any;
  workspaceId: string;
  sellerId: string;
  productId: string;
  variantId: string;
  nextQty: number;
  note: string;
}): Promise<void> {
  const safeNext = Math.max(0, Math.round(params.nextQty));
  const { data: current } = await params.admin
    .from("product_variants")
    .select("quantity_on_hand, track_inventory")
    .eq("id", params.variantId)
    .eq("workspace_id", params.workspaceId)
    .maybeSingle();

  if (!current) return;
  const beforeQty =
    typeof current.quantity_on_hand === "number" ? current.quantity_on_hand : 0;

  await params.admin
    .from("product_variants")
    .update({ quantity_on_hand: safeNext, track_inventory: true })
    .eq("id", params.variantId)
    .eq("workspace_id", params.workspaceId);

  if (beforeQty !== safeNext) {
    await params.admin.from("stock_movements").insert({
      workspace_id: params.workspaceId,
      seller_id: params.sellerId,
      product_id: params.productId,
      variant_id: params.variantId,
      reason: "correction",
      quantity_delta: safeNext - beforeQty,
      before_quantity_on_hand: beforeQty,
      after_quantity_on_hand: safeNext,
      note: params.note,
    });
  }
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
        payload =
          rawBody.length > 0
            ? (JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>)
            : {};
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

      try {
        if (shopDomain) {
          const nowIso = new Date().toISOString();
          const storeUrl = `https://${shopDomain}`;
          const { data: stores } = await untyped(admin)
            .from("connected_stores")
            .select("id, workspace_id, seller_id, order_count")
            .eq("provider", "shopify")
            .eq("store_url", storeUrl);

          const storeRows = (stores ?? []) as Array<{
            id: string;
            workspace_id: string;
            seller_id: string;
            order_count: number;
          }>;

          for (const store of storeRows) {
            if (topic === "orders/create") {
              await importExternalOrder(mapShopifyOrderPayload(store, payload));
            } else if (
              topic === "inventory_levels/update" &&
              payload.inventory_item_id !== undefined &&
              typeof payload.available === "number"
            ) {
              const itemId = String(payload.inventory_item_id);
              const locationId =
                payload.location_id !== undefined ? String(payload.location_id) : null;

              const { data: links } = await untyped(admin)
                .from("product_external_links")
                .select("id, product_id, variant_id, sync_enabled")
                .eq("store_id", store.id)
                .eq("external_inventory_item_id", itemId);

              for (const link of (links ?? []) as Array<{
                id: string;
                product_id: string;
                variant_id: string;
                sync_enabled: boolean;
              }>) {
                if (!link.sync_enabled) continue;
                const { data: curVar } = await untyped(admin)
                  .from("product_variants")
                  .select("quantity_on_hand")
                  .eq("id", link.variant_id)
                  .maybeSingle();
                const centralQty =
                  typeof curVar?.quantity_on_hand === "number" ? curVar.quantity_on_hand : null;

                // Flag stock conflict if store stock diverges from PakCommerce stock.
                if (centralQty !== null && centralQty !== Math.max(0, Math.round(payload.available))) {
                  await untyped(admin)
                    .from("product_external_links")
                    .update({
                      conflict_external_qty: Math.max(0, Math.round(payload.available)),
                      conflict_detected_at: nowIso,
                      ...(locationId ? { external_location_id: locationId } : {}),
                      updated_at: nowIso,
                    })
                    .eq("id", link.id);
                } else {
                  await untyped(admin)
                    .from("product_external_links")
                    .update({
                      conflict_external_qty: null,
                      conflict_detected_at: null,
                      ...(locationId ? { external_location_id: locationId } : {}),
                      last_synced_at: nowIso,
                      updated_at: nowIso,
                    })
                    .eq("id", link.id);
                }
              }
            } else if (topic === "products/update" && payload.id !== undefined) {
              const extProductId = String(payload.id);
              const { data: links } = await untyped(admin)
                .from("product_external_links")
                .select("product_id, variant_id, external_variant_id")
                .eq("store_id", store.id)
                .eq("external_product_id", extProductId);

              const linkList = (links ?? []) as Array<{
                product_id: string;
                variant_id: string;
                external_variant_id: string;
              }>;
              if (linkList.length === 0) continue;

              const productId = linkList[0]!.product_id;
              if (typeof payload.title === "string") {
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
                  .eq("id", productId)
                  .eq("workspace_id", store.workspace_id);
              }

              const variants = Array.isArray(payload.variants)
                ? (payload.variants as Array<Record<string, unknown>>)
                : [];
              const linkByExtVariant = new Map(
                linkList.map((l) => [l.external_variant_id, l.variant_id]),
              );

              for (const v of variants) {
                if (v.id === undefined) continue;
                const variantId = linkByExtVariant.get(String(v.id));
                if (!variantId) continue;

                const updatePatch: Record<string, unknown> = {};
                if (typeof v.title === "string" && v.title.trim()) updatePatch.title = v.title.trim();
                if (v.sku !== undefined) updatePatch.sku = typeof v.sku === "string" ? v.sku.trim() || null : null;
                if (v.price !== undefined) {
                  updatePatch.price_amount_minor = parsePriceToMinor(String(v.price));
                }
                if (Object.keys(updatePatch).length > 0) {
                  await untyped(admin)
                    .from("product_variants")
                    .update(updatePatch)
                    .eq("id", variantId)
                    .eq("workspace_id", store.workspace_id);
                }

                if (v.inventory_management === "shopify" && typeof v.inventory_quantity === "number") {
                  await applyVariantStockUpdate({
                    admin: untyped(admin),
                    workspaceId: store.workspace_id,
                    sellerId: store.seller_id,
                    productId,
                    variantId,
                    nextQty: v.inventory_quantity,
                    note: "Product updated on Shopify",
                  });
                }

                await untyped(admin)
                  .from("product_external_links")
                  .update({
                    ...(v.inventory_item_id != null
                      ? { external_inventory_item_id: String(v.inventory_item_id) }
                      : {}),
                    last_synced_at: nowIso,
                    updated_at: nowIso,
                  })
                  .eq("store_id", store.id)
                  .eq("variant_id", variantId);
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
