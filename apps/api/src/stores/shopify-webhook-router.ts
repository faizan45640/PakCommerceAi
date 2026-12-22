import { parsePriceToMinor, verifyShopifyWebhookHmac } from "@pakcommerce/integrations/stores";
import express, { Router } from "express";

import { createApiSupabaseAdminClient } from "../lib/supabase.js";
import { importExternalOrder, mapShopifyOrderPayload } from "./external-order-import.js";
import {
  normalizeShopifyProductPayload,
  recordInboundProductOffer,
} from "./inbound-offers.js";
import {
  applyInboundProductMetadataAndFanOut,
  handleInboundProductDeleted,
} from "./inbound-metadata.js";
import type { ProductEditVariantPatch } from "./outbound-sync.js";
import { applyInboundStoreStock } from "./store-inbound.js";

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
                await applyInboundStoreStock({
                  linkId: link.id,
                  storeId: store.id,
                  workspaceId: store.workspace_id,
                  sellerId: store.seller_id,
                  productId: link.product_id,
                  variantId: link.variant_id,
                  storeQty: payload.available,
                  note: "Stock updated on Shopify",
                  externalLocationId: locationId,
                });
              }
            } else if (topic === "products/delete" && payload.id !== undefined) {
              await handleInboundProductDeleted({
                storeId: store.id,
                workspaceId: store.workspace_id,
                externalProductId: String(payload.id),
              });
            } else if (
              (topic === "products/update" || topic === "products/create") &&
              payload.id !== undefined
            ) {
              const extProductId = String(payload.id);
              const { data: links } = await untyped(admin)
                .from("product_external_links")
                .select("id, product_id, variant_id, external_variant_id, sync_enabled")
                .eq("store_id", store.id)
                .eq("external_product_id", extProductId);

              const allLinks = (links ?? []) as Array<{
                id: string;
                product_id: string;
                variant_id: string;
                external_variant_id: string;
                sync_enabled: boolean;
              }>;
              const linkList = allLinks.filter((link) => link.sync_enabled);
              const normalized = normalizeShopifyProductPayload(payload);
              if (allLinks.length === 0) {
                if (normalized) {
                  await recordInboundProductOffer({
                    storeId: store.id,
                    workspaceId: store.workspace_id,
                    sellerId: store.seller_id,
                    provider: "shopify",
                    product: normalized,
                  });
                }
                continue;
              }
              if (linkList.length === 0) continue;

              const productId = linkList[0]!.product_id;
              const variantPatches: ProductEditVariantPatch[] = [];

              const variants = Array.isArray(payload.variants)
                ? (payload.variants as Array<Record<string, unknown>>)
                : [];
              const linkByExtVariant = new Map(
                linkList.map((l) => [l.external_variant_id, l]),
              );

              for (const v of variants) {
                if (v.id === undefined) continue;
                const link = linkByExtVariant.get(String(v.id));
                if (!link) continue;
                const variantId = link.variant_id;

                const updatePatch: Record<string, unknown> = {};
                const fanOutVariant: ProductEditVariantPatch = { variantId };
                if (typeof v.title === "string" && v.title.trim()) updatePatch.title = v.title.trim();
                if (v.sku !== undefined) {
                  const skuVal = typeof v.sku === "string" ? v.sku.trim() || null : null;
                  updatePatch.sku = skuVal;
                  fanOutVariant.sku = skuVal;
                }
                if (v.price !== undefined) {
                  const priceMinor = parsePriceToMinor(String(v.price));
                  updatePatch.price_amount_minor = priceMinor;
                  fanOutVariant.priceAmountMinor = priceMinor;
                }
                if (fanOutVariant.priceAmountMinor !== undefined || fanOutVariant.sku !== undefined) {
                  variantPatches.push(fanOutVariant);
                }
                if (Object.keys(updatePatch).length > 0) {
                  await untyped(admin)
                    .from("product_variants")
                    .update(updatePatch)
                    .eq("id", variantId)
                    .eq("workspace_id", store.workspace_id);
                }

                if (v.inventory_management === "shopify" && typeof v.inventory_quantity === "number") {
                  await applyInboundStoreStock({
                    linkId: link.id,
                    storeId: store.id,
                    workspaceId: store.workspace_id,
                    sellerId: store.seller_id,
                    productId,
                    variantId,
                    storeQty: v.inventory_quantity,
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
                  .eq("id", link.id);
              }

              const rawStatus = String(payload.status ?? "").toLowerCase();
              const status =
                payload.status !== undefined
                  ? rawStatus === "active"
                    ? "active"
                    : rawStatus === "archived"
                      ? "archived"
                      : "draft"
                  : undefined;

              await applyInboundProductMetadataAndFanOut({
                sourceStoreId: store.id,
                workspaceId: store.workspace_id,
                sellerId: store.seller_id,
                provider: "shopify",
                externalProductId: extProductId,
                productId,
                ...(normalized
                  ? {
                      title: normalized.title,
                      description: normalized.description,
                      status: normalized.status,
                      tags: normalized.tags,
                      ...(normalized.categories && normalized.categories.length > 0
                        ? { categories: normalized.categories }
                        : {}),
                      ...(normalized.imageUrl ? { imageUrl: normalized.imageUrl } : {}),
                    }
                  : {
                      ...(typeof payload.title === "string" ? { title: payload.title } : {}),
                      ...(status !== undefined ? { status } : {}),
                    }),
                variantPatches,
              });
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
