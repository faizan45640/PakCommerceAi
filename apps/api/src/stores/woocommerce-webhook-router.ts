import {
  createStoreConnector,
  parsePriceToMinor,
  verifyWooCommerceWebhookHmac,
  type NormalizedExternalVariant,
} from "@pakcommerce/integrations/stores";
import express, { Router } from "express";

import { createApiSupabaseAdminClient } from "../lib/supabase.js";
import { readStoreCredentialsSecret, readVaultSecret } from "./credential-vault.js";
import { importExternalOrder, mapWooCommerceOrderPayload } from "./external-order-import.js";
import {
  normalizeWooCommerceProductPayload,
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
 * using each store's own Vault-backed webhook secret (SEC-03).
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
        .select(
          "id, workspace_id, seller_id, store_url, order_count, webhook_secret_id, credentials_secret_id",
        )
        .eq("provider", "woocommerce")
        .ilike("store_url", `${sourceUrl}%`);

      const storeRows = (stores ?? []) as Array<{
        id: string;
        workspace_id: string;
        seller_id: string;
        store_url: string;
        order_count: number;
        webhook_secret_id: string | null;
        credentials_secret_id: string | null;
      }>;

      let matched: (typeof storeRows)[number] | undefined;
      for (const store of storeRows) {
        if (!store.webhook_secret_id) continue;
        try {
          const secret = await readVaultSecret(store.webhook_secret_id);
          if (verifyWooCommerceWebhookHmac(rawBody, signature, secret)) {
            matched = store;
            break;
          }
        } catch {
          // Try the next store when a Vault secret cannot be read.
        }
      }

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
          await importExternalOrder(mapWooCommerceOrderPayload(matched, payload));
        } else if (topic === "product.deleted" && payload.id !== undefined) {
          await handleInboundProductDeleted({
            storeId: matched.id,
            workspaceId: matched.workspace_id,
            externalProductId: String(payload.id),
          });
        } else if (
          (topic === "product.updated" || topic === "product.created") &&
          payload.id !== undefined
        ) {
          const extProductId = String(payload.id);
          const { data: links } = await untyped(admin)
            .from("product_external_links")
            .select("id, product_id, variant_id, external_variant_id, sync_enabled")
            .eq("store_id", matched.id)
            .eq("external_product_id", extProductId);

          const allLinks = (links ?? []) as Array<{
            id: string;
            product_id: string;
            variant_id: string;
            external_variant_id: string;
            sync_enabled: boolean;
          }>;
          const linkList = allLinks.filter((link) => link.sync_enabled);
          const normalizedOffer = normalizeWooCommerceProductPayload(payload);
          if (allLinks.length === 0) {
            if (normalizedOffer) {
              await recordInboundProductOffer({
                storeId: matched.id,
                workspaceId: matched.workspace_id,
                sellerId: matched.seller_id,
                provider: "woocommerce",
                product: normalizedOffer,
              });
            }
          } else if (linkList.length > 0) {
            const productId = linkList[0]!.product_id;
            const variantPatches: ProductEditVariantPatch[] = [];

            const isVariable =
              String(payload.type ?? "").toLowerCase() === "variable" || linkList.length > 1;
            let variantsByExtId: Map<string, NormalizedExternalVariant> | null = null;
            if (isVariable && matched.credentials_secret_id) {
              try {
                const credentials = await readStoreCredentialsSecret(
                  matched.credentials_secret_id,
                );
                const connector = createStoreConnector(matched.store_url, credentials, fetch);
                if (connector.fetchVariants) {
                  const variants = await connector.fetchVariants(extProductId);
                  variantsByExtId = new Map(variants.map((v) => [v.externalId, v]));
                }
              } catch (error) {
                console.warn(
                  `[woocommerce-webhook] Could not fetch variations for product ${extProductId}:`,
                  error,
                );
              }
            }

            for (const link of linkList) {
              const normalized = variantsByExtId?.get(link.external_variant_id);
              if (normalized) {
                const patch: Record<string, unknown> = {
                  price_amount_minor: normalized.priceAmountMinor,
                };
                if (normalized.sku !== undefined) patch.sku = normalized.sku;
                variantPatches.push({
                  variantId: link.variant_id,
                  priceAmountMinor: normalized.priceAmountMinor,
                  ...(normalized.sku !== undefined ? { sku: normalized.sku } : {}),
                });
                if (
                  normalized.trackInventory &&
                  normalized.quantityOnHand !== null
                ) {
                  await untyped(admin)
                    .from("product_variants")
                    .update(patch)
                    .eq("id", link.variant_id)
                    .eq("workspace_id", matched.workspace_id);
                  await applyInboundStoreStock({
                    linkId: link.id,
                    storeId: matched.id,
                    workspaceId: matched.workspace_id,
                    sellerId: matched.seller_id,
                    productId,
                    variantId: link.variant_id,
                    storeQty: normalized.quantityOnHand,
                    note: "Product updated on WooCommerce",
                  });
                } else {
                  await untyped(admin)
                    .from("product_variants")
                    .update(patch)
                    .eq("id", link.variant_id)
                    .eq("workspace_id", matched.workspace_id);
                }
                continue;
              }

              if (isVariable || linkList.length !== 1) continue;

              // Simple product: the payload itself describes the only linked variant.
              const patch: Record<string, unknown> = {};
              const fanOutVariant: ProductEditVariantPatch = { variantId: link.variant_id };
              if (payload.price !== undefined && payload.price !== "") {
                const priceMinor = parsePriceToMinor(String(payload.price));
                patch.price_amount_minor = priceMinor;
                fanOutVariant.priceAmountMinor = priceMinor;
              }
              if (typeof payload.sku === "string") {
                const skuVal = payload.sku.trim() || null;
                patch.sku = skuVal;
                fanOutVariant.sku = skuVal;
              }
              if (fanOutVariant.priceAmountMinor !== undefined || fanOutVariant.sku !== undefined) {
                variantPatches.push(fanOutVariant);
              }
              if (Object.keys(patch).length > 0) {
                await untyped(admin)
                  .from("product_variants")
                  .update(patch)
                  .eq("id", link.variant_id)
                  .eq("workspace_id", matched.workspace_id);
              }

              const managesStock = Boolean(payload.manage_stock);
              if (managesStock && typeof payload.stock_quantity === "number") {
                await applyInboundStoreStock({
                  linkId: link.id,
                  storeId: matched.id,
                  workspaceId: matched.workspace_id,
                  sellerId: matched.seller_id,
                  productId,
                  variantId: link.variant_id,
                  storeQty: payload.stock_quantity,
                  note: "Product updated on WooCommerce",
                });
              } else {
                await untyped(admin)
                  .from("product_external_links")
                  .update({ last_synced_at: nowIso, updated_at: nowIso })
                  .eq("id", link.id);
              }
            }

            const rawStatus = String(payload.status ?? "").toLowerCase();
            const status =
              payload.status !== undefined
                ? rawStatus === "publish"
                  ? "active"
                  : rawStatus === "trash"
                    ? "archived"
                    : "draft"
                : undefined;

            await applyInboundProductMetadataAndFanOut({
              sourceStoreId: matched.id,
              workspaceId: matched.workspace_id,
              sellerId: matched.seller_id,
              provider: "woocommerce",
              externalProductId: extProductId,
              productId,
              ...(normalizedOffer
                ? {
                    title: normalizedOffer.title,
                    description: normalizedOffer.description,
                    status: normalizedOffer.status,
                    tags: normalizedOffer.tags,
                    ...(normalizedOffer.categories && normalizedOffer.categories.length > 0
                      ? { categories: normalizedOffer.categories }
                      : {}),
                    ...(normalizedOffer.imageUrl ? { imageUrl: normalizedOffer.imageUrl } : {}),
                  }
                : {
                    ...(typeof payload.name === "string" && payload.name.trim()
                      ? { title: payload.name.trim() }
                      : {}),
                    ...(status !== undefined ? { status } : {}),
                  }),
              variantPatches,
            });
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
