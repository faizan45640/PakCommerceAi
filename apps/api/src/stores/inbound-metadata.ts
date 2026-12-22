import type { StoreProvider } from "@pakcommerce/shared";

import { createApiSupabaseAdminClient } from "../lib/supabase.js";
import { mirrorExternalImageToStorage } from "../lib/storage.js";
import { slugifyTitle } from "../products/product-slug.js";
import { pushProductEditsToConnectedStores } from "./channel-control-service.js";
import type { ProductEditVariantPatch } from "./outbound-sync.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function untyped(client: unknown): any {
  return client;
}

export interface InboundProductMetadataInput {
  sourceStoreId: string;
  workspaceId: string;
  sellerId: string;
  provider: StoreProvider;
  externalProductId: string;
  productId: string;
  title?: string;
  description?: string | null;
  status?: "active" | "draft" | "archived";
  tags?: string[];
  categories?: string[];
  imageUrl?: string | null;
  variantPatches?: ProductEditVariantPatch[];
}

/**
 * Ensures incoming category names exist in the workspace and returns merged
 * category UUIDs so local subcategories are preserved.
 */
async function mergeWorkspaceCategories(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  workspaceId: string,
  sellerId: string,
  productId: string,
  names: string[] | undefined,
): Promise<{ categoryIds?: string[]; categoryNames?: string[] }> {
  if (!names) return {};
  const cleaned = [...new Set(names.map((n) => n.trim()).filter(Boolean))];
  if (cleaned.length === 0) return {};

  const { data: existingRows } = await admin
    .from("categories")
    .select("id, name, slug")
    .eq("workspace_id", workspaceId);

  const bySlug = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const row of (existingRows ?? []) as Array<{ id: string; name: string; slug: string }>) {
    bySlug.set(row.slug.toLowerCase(), row.id);
    byName.set(row.name.trim().toLowerCase(), row.id);
  }

  const incomingIds: string[] = [];
  for (const name of cleaned) {
    const slug = slugifyTitle(name);
    const existingId = byName.get(name.toLowerCase()) ?? bySlug.get(slug);
    if (existingId) {
      incomingIds.push(existingId);
      continue;
    }
    const { data: inserted, error } = await admin
      .from("categories")
      .insert({
        workspace_id: workspaceId,
        seller_id: sellerId,
        name: name.slice(0, 120),
        slug: slug.slice(0, 150),
        channel_mappings: {},
      })
      .select("id")
      .maybeSingle();
    if (!error && inserted?.id) {
      const id = inserted.id as string;
      bySlug.set(slug, id);
      byName.set(name.toLowerCase(), id);
      incomingIds.push(id);
    }
  }

  if (incomingIds.length === 0) return { categoryNames: cleaned };

  const { data: productRow } = await admin
    .from("products")
    .select("category_ids")
    .eq("id", productId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  const currentIds = (productRow?.category_ids as string[] | null) ?? [];
  return {
    categoryIds: [...new Set([...currentIds, ...incomingIds])],
    categoryNames: cleaned,
  };
}

/**
 * Updates product metadata (title, description, status, tags, categories, primary
 * image) from an external webhook and fans the edit out to all OTHER connected
 * stores (`excludeStoreIds: [sourceStoreId]`) so there is never an echo loop.
 */
export async function applyInboundProductMetadataAndFanOut(
  input: InboundProductMetadataInput,
): Promise<void> {
  const admin = createApiSupabaseAdminClient();
  const { categoryIds, categoryNames } = await mergeWorkspaceCategories(
    untyped(admin),
    input.workspaceId,
    input.sellerId,
    input.productId,
    input.categories,
  );

  const productPatch: Record<string, unknown> = {};
  if (input.title !== undefined) productPatch.title = input.title;
  if (input.description !== undefined) productPatch.description = input.description;
  if (input.status !== undefined) productPatch.status = input.status;
  if (input.tags !== undefined) productPatch.tags = input.tags;
  if (categoryIds !== undefined) productPatch.category_ids = categoryIds;

  if (Object.keys(productPatch).length > 0) {
    await untyped(admin)
      .from("products")
      .update(productPatch)
      .eq("id", input.productId)
      .eq("workspace_id", input.workspaceId);
  }

  let persistedImageUrl: string | undefined;
  if (input.imageUrl) {
    persistedImageUrl = await mirrorExternalImageToStorage(
      input.workspaceId,
      input.productId,
      input.imageUrl,
    );
    const { data: existingPrimary } = await untyped(admin)
      .from("product_images")
      .select("id, url")
      .eq("product_id", input.productId)
      .eq("is_primary", true)
      .maybeSingle();
    if (existingPrimary?.id) {
      if (existingPrimary.url !== persistedImageUrl) {
        await untyped(admin)
          .from("product_images")
          .update({
            url: persistedImageUrl,
            alt_text: (input.title ?? "").slice(0, 160) || null,
            source: { provider: input.provider, externalId: input.externalProductId },
          })
          .eq("id", existingPrimary.id);
      }
    } else {
      await untyped(admin).from("product_images").insert({
        product_id: input.productId,
        workspace_id: input.workspaceId,
        seller_id: input.sellerId,
        url: persistedImageUrl,
        alt_text: (input.title ?? "").slice(0, 160) || null,
        position: 0,
        is_primary: true,
        source: { provider: input.provider, externalId: input.externalProductId },
      });
    }
  }

  const fanOutPatch = {
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.description !== undefined ? { description: input.description } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...(input.tags !== undefined ? { tags: input.tags } : {}),
    ...(categoryNames !== undefined ? { categories: categoryNames } : {}),
    ...(input.variantPatches && input.variantPatches.length > 0
      ? { variants: input.variantPatches }
      : {}),
  };

  if (Object.keys(fanOutPatch).length > 0) {
    void pushProductEditsToConnectedStores(input.workspaceId, input.productId, fanOutPatch, {
      excludeStoreIds: [input.sourceStoreId],
      triggeredBy: "webhook",
    });
  }
}

/**
 * Handles a product deleted on Shopify/WooCommerce (3-way delete):
 * 1. Removes the stale external link row(s) for the source store and dismisses any pending offer.
 * 2. Soft-archives the central product in PakCommerce (`status = "archived"`).
 * 3. Fans `status: "archived"` out to all OTHER connected stores (`archived` on Shopify, `trash` on WooCommerce).
 */
export async function handleInboundProductDeleted(input: {
  storeId: string;
  workspaceId: string;
  externalProductId: string;
}): Promise<void> {
  const admin = createApiSupabaseAdminClient();
  const nowIso = new Date().toISOString();

  // Read linked product_id(s) before deleting the source store's link rows.
  const { data: linkRows } = await untyped(admin)
    .from("product_external_links")
    .select("product_id")
    .eq("store_id", input.storeId)
    .eq("workspace_id", input.workspaceId)
    .eq("external_product_id", input.externalProductId);

  const affectedProductIds = [
    ...new Set(
      ((linkRows ?? []) as Array<{ product_id: string }>).map((row) => row.product_id),
    ),
  ];

  await Promise.all([
    untyped(admin)
      .from("product_external_links")
      .delete()
      .eq("store_id", input.storeId)
      .eq("workspace_id", input.workspaceId)
      .eq("external_product_id", input.externalProductId),
    untyped(admin)
      .from("store_inbound_offers")
      .update({ status: "dismissed", decided_at: nowIso })
      .eq("store_id", input.storeId)
      .eq("workspace_id", input.workspaceId)
      .eq("external_product_id", input.externalProductId)
      .eq("status", "pending"),
  ]);

  for (const productId of affectedProductIds) {
    await untyped(admin)
      .from("products")
      .update({ status: "archived", archived_at: nowIso })
      .eq("id", productId)
      .eq("workspace_id", input.workspaceId);

    void pushProductEditsToConnectedStores(
      input.workspaceId,
      productId,
      { status: "archived" },
      { excludeStoreIds: [input.storeId], triggeredBy: "webhook" },
    );
  }
}
