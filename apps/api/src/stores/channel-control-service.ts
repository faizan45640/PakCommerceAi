import { createStoreConnector } from "@pakcommerce/integrations/stores";
import type { StockConflict } from "@pakcommerce/shared";

import { ConflictError, NotFoundError } from "../lib/http-errors.js";
import { createApiSupabaseAdminClient } from "../lib/supabase.js";
import type { SellerContext } from "../middleware/seller-context.js";
import { buildShopifyConnectorOptions } from "./connector-options.js";
import { readStoreCredentialsSecret } from "./credential-vault.js";
import {
  enqueueProductEditPush,
  enqueueStockPush,
  type ProductEditPatch,
} from "./outbound-sync.js";
import { setStoreStock } from "./store-stock.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function untyped(client: unknown): any {
  return client;
}

export interface ProductChannelStatus {
  storeId: string;
  storeName: string;
  storeUrl: string;
  provider: "shopify" | "woocommerce" | "mock";
  linked: boolean;
  linkId: string | null;
  externalProductId: string | null;
  syncEnabled: boolean;
  lastSyncedAt: string | null;
  conflict: {
    linkId: string;
    variantId: string;
    variantTitle: string;
    centralQty: number | null;
    externalQty: number;
    detectedAt: string | null;
  } | null;
}

/** Lists every connected store + its link/sync/conflict status for a single product. */
export async function getProductChannelStatuses(
  auth: SellerContext,
  workspaceId: string,
  productId: string,
): Promise<ProductChannelStatus[]> {
  const [{ data: stores, error: storeErr }, { data: links, error: linkErr }] = await Promise.all([
    untyped(auth.db)
      .from("connected_stores")
      .select("id, name, store_url, provider")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: true }),
    untyped(auth.db)
      .from("product_external_links")
      .select(
        "id, store_id, variant_id, external_product_id, sync_enabled, last_synced_at, conflict_external_qty, conflict_detected_at",
      )
      .eq("workspace_id", workspaceId)
      .eq("product_id", productId),
  ]);
  if (storeErr) throw new Error(storeErr.message, { cause: storeErr });
  if (linkErr) throw new Error(linkErr.message, { cause: linkErr });

  const linkRows = (links ?? []) as Array<{
    id: string;
    store_id: string;
    variant_id: string;
    external_product_id: string;
    sync_enabled: boolean;
    last_synced_at: string | null;
    conflict_external_qty: number | null;
    conflict_detected_at: string | null;
  }>;

  const conflictVariantIds = linkRows
    .filter((l) => l.conflict_external_qty !== null)
    .map((l) => l.variant_id);
  const variantMeta = new Map<string, { title: string; qty: number | null }>();
  if (conflictVariantIds.length > 0) {
    const { data: variants } = await auth.db
      .from("product_variants")
      .select("id, title, quantity_on_hand")
      .in("id", conflictVariantIds);
    for (const v of variants ?? []) {
      variantMeta.set(v.id, { title: v.title, qty: v.quantity_on_hand });
    }
  }

  return ((stores ?? []) as Array<{
    id: string;
    name: string;
    store_url: string;
    provider: "shopify" | "woocommerce" | "mock";
  }>).map((store) => {
    const storeLinks = linkRows.filter((l) => l.store_id === store.id);
    if (storeLinks.length === 0) {
      return {
        storeId: store.id,
        storeName: store.name,
        storeUrl: store.store_url,
        provider: store.provider,
        linked: false,
        linkId: null,
        externalProductId: null,
        syncEnabled: false,
        lastSyncedAt: null,
        conflict: null,
      };
    }

    const first = storeLinks[0]!;
    const conflictLink = storeLinks.find((l) => l.conflict_external_qty !== null);
    const meta = conflictLink ? variantMeta.get(conflictLink.variant_id) : undefined;

    return {
      storeId: store.id,
      storeName: store.name,
      storeUrl: store.store_url,
      provider: store.provider,
      linked: true,
      linkId: first.id,
      externalProductId: first.external_product_id,
      syncEnabled: storeLinks.some((l) => l.sync_enabled),
      lastSyncedAt: first.last_synced_at,
      conflict: conflictLink
        ? {
            linkId: conflictLink.id,
            variantId: conflictLink.variant_id,
            variantTitle: meta?.title ?? "Default",
            centralQty: meta?.qty ?? null,
            externalQty: conflictLink.conflict_external_qty!,
            detectedAt: conflictLink.conflict_detected_at,
          }
        : null,
    };
  });
}

/** Per-product ON/OFF sync toggle for one connected store. */
export async function setProductStoreSyncEnabled(
  auth: SellerContext,
  workspaceId: string,
  productId: string,
  storeId: string,
  enabled: boolean,
): Promise<void> {
  const { error } = await untyped(auth.db)
    .from("product_external_links")
    .update({ sync_enabled: enabled, updated_at: new Date().toISOString() })
    .eq("workspace_id", workspaceId)
    .eq("product_id", productId)
    .eq("store_id", storeId);
  if (error) throw new Error(error.message, { cause: error });
}

/** Resolves workspace category UUIDs to ordered category names (parent names included). */
export async function resolveCategoryNamesForIds(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  workspaceId: string,
  categoryIds: string[],
): Promise<string[]> {
  if (categoryIds.length === 0) return [];
  const { data } = await db
    .from("categories")
    .select("id, name, parent_id")
    .eq("workspace_id", workspaceId);
  const rows = (data ?? []) as Array<{ id: string; name: string; parent_id: string | null }>;
  const byId = new Map(rows.map((r) => [r.id, r]));

  const names: string[] = [];
  const seen = new Set<string>();
  const add = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    names.push(trimmed);
  };

  for (const id of categoryIds) {
    const cat = byId.get(id);
    if (!cat) continue;
    add(cat.name);
    if (cat.parent_id) {
      const parent = byId.get(cat.parent_id);
      if (parent) add(parent.name);
    }
  }
  return names;
}

/** 1-click Publish a central PakCommerce product out to a connected Shopify or WooCommerce store. */
export async function publishProductToStore(
  auth: SellerContext,
  workspaceId: string,
  productId: string,
  storeId: string,
): Promise<{ externalProductId: string; storeName: string }> {
  const admin = createApiSupabaseAdminClient();

  const { data: existing } = await untyped(admin)
    .from("product_external_links")
    .select("id")
    .eq("store_id", storeId)
    .eq("product_id", productId)
    .limit(1)
    .maybeSingle();
  if (existing) {
    throw new ConflictError("This product is already published to that store.");
  }

  const [{ data: store }, { data: product }, { data: variants }, { data: images }] =
    await Promise.all([
      untyped(admin)
        .from("connected_stores")
        .select("id, name, store_url, provider, credentials_secret_id")
        .eq("id", storeId)
        .eq("workspace_id", workspaceId)
        .maybeSingle(),
      auth.db
        .from("products")
        .select("id, title, description, status, tags, category_ids")
        .eq("id", productId)
        .eq("workspace_id", workspaceId)
        .maybeSingle(),
      auth.db
        .from("product_variants")
        .select(
          "id, title, sku, price_amount_minor, compare_at_price_amount_minor, quantity_on_hand, track_inventory",
        )
        .eq("product_id", productId)
        .eq("workspace_id", workspaceId)
        .order("position", { ascending: true }),
      auth.db
        .from("product_images")
        .select("url, is_primary")
        .eq("product_id", productId)
        .eq("workspace_id", workspaceId)
        .order("is_primary", { ascending: false })
        .limit(1),
    ]);

  if (!store) throw new NotFoundError("Connected store not found.");
  if (!product) throw new NotFoundError("Product not found.");
  if (!variants || variants.length === 0) throw new NotFoundError("Product has no options to publish.");

  const payload = await readStoreCredentialsSecret(store.credentials_secret_id as string | null);
  const connector = createStoreConnector(
    store.store_url as string,
    payload,
    fetch,
    buildShopifyConnectorOptions(storeId, workspaceId),
  );

  const categories = await resolveCategoryNamesForIds(
    auth.db,
    workspaceId,
    (product.category_ids as string[] | null) ?? [],
  );

  const published = await connector.createProduct({
    title: product.title,
    description: product.description,
    status: product.status as "active" | "draft" | "archived",
    tags: product.tags ?? [],
    ...(categories.length > 0 ? { categories } : {}),
    imageUrl: images?.[0]?.url ?? null,
    variants: variants.map((v) => ({
      localVariantId: v.id,
      title: v.title,
      sku: v.sku,
      priceAmountMinor: v.price_amount_minor,
      compareAtAmountMinor: v.compare_at_price_amount_minor,
      quantityOnHand: v.quantity_on_hand,
      trackInventory: v.track_inventory,
    })),
  });

  const nowIso = new Date().toISOString();
  const variantQtyById = new Map(
    (variants as Array<{ id: string; quantity_on_hand: number | null; track_inventory: boolean }>).map(
      (v) => [v.id, v.track_inventory && v.quantity_on_hand !== null ? v.quantity_on_hand : null],
    ),
  );
  await untyped(admin).from("product_external_links").insert(
    published.variants.map((v) => ({
      store_id: storeId,
      workspace_id: workspaceId,
      seller_id: auth.sellerId,
      external_product_id: published.externalProductId,
      external_variant_id: v.externalVariantId,
      external_inventory_item_id: v.externalInventoryItemId ?? null,
      product_id: productId,
      variant_id: v.localVariantId,
      sync_enabled: true,
      last_synced_qty: variantQtyById.get(v.localVariantId) ?? null,
      last_synced_at: nowIso,
    })),
  );

  return { externalProductId: published.externalProductId, storeName: store.name as string };
}

export interface ConflictLinkRow {
  id: string;
  store_id: string;
  product_id: string;
  variant_id: string;
  conflict_external_qty: number;
  conflict_detected_at: string | null;
}

export interface ConflictVariantRow {
  id: string;
  title: string | null;
  sku: string | null;
  quantity_on_hand: number | null;
}

/**
 * Joins open conflict links with their product, option and store. Pure, so it
 * is tested without a database. A link whose product, option or store is gone
 * is dropped: there is nothing left for the seller to decide. Newest first.
 */
export function toStockConflicts(
  links: ConflictLinkRow[],
  variants: ConflictVariantRow[],
  products: Array<{ id: string; title: string }>,
  stores: Array<{ id: string; name: string; provider: StockConflict["provider"] }>,
): StockConflict[] {
  const variantById = new Map(variants.map((v) => [v.id, v]));
  const productById = new Map(products.map((p) => [p.id, p]));
  const storeById = new Map(stores.map((s) => [s.id, s]));

  const conflicts: StockConflict[] = [];
  for (const link of links) {
    const variant = variantById.get(link.variant_id);
    const product = productById.get(link.product_id);
    const store = storeById.get(link.store_id);
    if (!variant || !product || !store) continue;

    const title = variant.title?.trim();
    conflicts.push({
      linkId: link.id,
      storeId: store.id,
      storeName: store.name,
      provider: store.provider,
      productId: product.id,
      productTitle: product.title,
      variantId: variant.id,
      variantTitle: title && title !== "Default" ? title : null,
      sku: variant.sku,
      pakcommerceQuantity: variant.quantity_on_hand,
      storeQuantity: link.conflict_external_qty,
      detectedAt: link.conflict_detected_at,
    });
  }

  return conflicts.sort((a, b) => (b.detectedAt ?? "").localeCompare(a.detectedAt ?? ""));
}

/** Every open stock conflict in the workspace, or only one product's. Reads as the seller (RLS applies). */
export async function listStockConflicts(
  auth: SellerContext,
  workspaceId: string,
  productId?: string,
): Promise<StockConflict[]> {
  let query = untyped(auth.db)
    .from("product_external_links")
    .select("id, store_id, product_id, variant_id, conflict_external_qty, conflict_detected_at")
    .eq("workspace_id", workspaceId)
    .not("conflict_external_qty", "is", null);
  if (productId) query = query.eq("product_id", productId);

  const { data: links, error } = await query;
  if (error) throw new Error(error.message, { cause: error });
  const linkRows = (links ?? []) as ConflictLinkRow[];
  if (linkRows.length === 0) return [];

  const unique = (ids: string[]) => [...new Set(ids)];
  const [variantResult, productResult, storeResult] = await Promise.all([
    auth.db
      .from("product_variants")
      .select("id, title, sku, quantity_on_hand")
      .eq("workspace_id", workspaceId)
      .in("id", unique(linkRows.map((l) => l.variant_id))),
    auth.db
      .from("products")
      .select("id, title")
      .eq("workspace_id", workspaceId)
      .in("id", unique(linkRows.map((l) => l.product_id))),
    untyped(auth.db)
      .from("connected_stores")
      .select("id, name, provider")
      .eq("workspace_id", workspaceId)
      .in("id", unique(linkRows.map((l) => l.store_id))),
  ]);
  for (const result of [variantResult, productResult, storeResult]) {
    if (result.error) throw new Error(result.error.message, { cause: result.error });
  }

  return toStockConflicts(
    linkRows,
    (variantResult.data ?? []) as ConflictVariantRow[],
    (productResult.data ?? []) as Array<{ id: string; title: string }>,
    (storeResult.data ?? []) as Array<{ id: string; name: string; provider: StockConflict["provider"] }>,
  );
}

/** Resolves a stock conflict: keep PakCommerce value (push to store) or keep store value (update central + audit row). */
export async function resolveStockConflict(
  auth: SellerContext,
  workspaceId: string,
  linkId: string,
  resolution: "keep_central" | "keep_store",
): Promise<{ message: string }> {
  const admin = createApiSupabaseAdminClient();
  const { data: link, error } = await untyped(auth.db)
    .from("product_external_links")
    .select(
      "id, store_id, product_id, variant_id, external_product_id, external_variant_id, external_inventory_item_id, external_location_id, conflict_external_qty",
    )
    .eq("id", linkId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();

  if (error) throw new Error(error.message, { cause: error });
  if (!link) throw new NotFoundError("Conflict link not found.");

  const { data: variant } = await auth.db
    .from("product_variants")
    .select("quantity_on_hand")
    .eq("id", link.variant_id)
    .maybeSingle();
  const centralQty = typeof variant?.quantity_on_hand === "number" ? variant.quantity_on_hand : 0;
  const externalQty =
    typeof link.conflict_external_qty === "number" ? link.conflict_external_qty : centralQty;
  const nowIso = new Date().toISOString();

  if (resolution === "keep_store") {
    if (centralQty !== externalQty) {
      const stockResult = await setStoreStock({
        workspaceId,
        variantId: link.variant_id,
        targetQuantity: externalQty,
        performedBy: auth.sellerId,
        note: "Resolved conflict: kept store stock value",
        reason: "correction",
        ensureTracked: true,
      });

      if (!stockResult.applied && stockResult.reason !== "stock_unchanged") {
        throw new ConflictError(
          stockResult.reason === "stock_below_reserved"
            ? `Can't set PakCommerce to ${externalQty}: more pieces than that are held for open orders. Fulfil or cancel those orders first, or use PakCommerce's number instead. Nothing was changed.`
            : "Couldn't update PakCommerce stock. Nothing was changed, so please try again.",
        );
      }
    }

    await untyped(admin)
      .from("product_external_links")
      .update({
        conflict_external_qty: null,
        conflict_detected_at: null,
        last_synced_qty: externalQty,
        last_synced_at: nowIso,
        updated_at: nowIso,
      })
      .eq("id", link.id);

    void enqueueStockPush({
      workspaceId,
      variantIds: [link.variant_id],
      excludeStoreIds: [link.store_id],
      triggeredBy: "manual",
    }).catch((err) => console.warn("[channel-sync] Outbound stock push warning:", err));

    return { message: `Updated PakCommerce stock to ${externalQty}.` };
  }

  // keep_central: push central stock to the connected store.
  const { data: store } = await untyped(admin)
    .from("connected_stores")
    .select("id, name, store_url, credentials_secret_id")
    .eq("id", link.store_id)
    .maybeSingle();
  if (!store) throw new NotFoundError("Connected store not found.");

  const payload = await readStoreCredentialsSecret(store.credentials_secret_id as string | null);
  const connector = createStoreConnector(
    store.store_url as string,
    payload,
    fetch,
    buildShopifyConnectorOptions(store.id as string, workspaceId),
  );
  const result = await connector.updateInventory({
    externalProductId: link.external_product_id,
    externalVariantId: link.external_variant_id,
    externalInventoryItemId: link.external_inventory_item_id,
    externalLocationId: link.external_location_id,
    quantity: centralQty,
  });

  await untyped(admin)
    .from("product_external_links")
    .update({
      ...(result.externalLocationId ? { external_location_id: result.externalLocationId } : {}),
      conflict_external_qty: null,
      conflict_detected_at: null,
      last_synced_qty: centralQty,
      last_synced_at: nowIso,
      updated_at: nowIso,
    })
    .eq("id", link.id);

  return { message: `Updated ${store.name as string} stock to ${centralQty}.` };
}

/** Pushes title, description, status, tags, or variant price/SKU edits outbound to all enabled linked stores (queued when Redis is configured). */
export async function pushProductEditsToConnectedStores(
  workspaceId: string,
  productId: string,
  patch: ProductEditPatch,
  options?: { excludeStoreIds?: string[]; triggeredBy?: "manual" | "webhook" },
): Promise<void> {
  try {
    await enqueueProductEditPush(
      {
        workspaceId,
        productId,
        patch,
        ...(options?.excludeStoreIds ? { excludeStoreIds: options.excludeStoreIds } : {}),
      },
      options?.triggeredBy ?? "manual",
    );
  } catch (err) {
    console.error("[channel-sync] Outbound product edit failed:", err);
  }
}

/** Applies active category rules for a product: publishes it to each rule's store. */
export async function applyCategorySyncRules(
  auth: SellerContext,
  workspaceId: string,
  productId: string,
  categoryIds: string[],
): Promise<void> {
  if (categoryIds.length === 0) return;
  try {
    const { data: rules, error } = await untyped(auth.db)
      .from("category_sync_rules")
      .select("store_id")
      .eq("workspace_id", workspaceId)
      .eq("is_active", true)
      .eq("auto_publish", true)
      .in("category_id", categoryIds);
    if (error) throw new Error(error.message, { cause: error });

    for (const rule of (rules ?? []) as Array<{ store_id: string }>) {
      try {
        await publishProductToStore(auth, workspaceId, productId, rule.store_id);
      } catch (err) {
        if (err instanceof ConflictError) continue;
        console.warn(
          `[category-sync] Auto-publish failed for product ${productId} to store ${rule.store_id}:`,
          err,
        );
      }
    }
  } catch (err) {
    console.warn("[category-sync] Could not apply category sync rules:", err);
  }
}

/** Category-based sync rules CRUD. */
export async function listCategorySyncRules(auth: SellerContext, workspaceId: string) {
  const { data, error } = await untyped(auth.db)
    .from("category_sync_rules")
    .select("id, workspace_id, category_id, store_id, auto_publish, is_active, created_at")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message, { cause: error });
  return (data ?? []) as Array<{
    id: string;
    workspace_id: string;
    category_id: string;
    store_id: string;
    auto_publish: boolean;
    is_active: boolean;
    created_at: string;
  }>;
}

export async function upsertCategorySyncRule(
  auth: SellerContext,
  input: { workspaceId: string; categoryId: string; storeId: string; autoPublish?: boolean },
) {
  const { data, error } = await untyped(auth.db)
    .from("category_sync_rules")
    .upsert(
      {
        workspace_id: input.workspaceId,
        seller_id: auth.sellerId,
        category_id: input.categoryId,
        store_id: input.storeId,
        auto_publish: input.autoPublish ?? true,
        is_active: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "workspace_id,category_id,store_id" },
    )
    .select("id, workspace_id, category_id, store_id, auto_publish, is_active, created_at")
    .single();
  if (error) throw new Error(error.message, { cause: error });
  return data;
}

export async function deleteCategorySyncRule(auth: SellerContext, workspaceId: string, ruleId: string) {
  const { error } = await untyped(auth.db)
    .from("category_sync_rules")
    .delete()
    .eq("id", ruleId)
    .eq("workspace_id", workspaceId);
  if (error) throw new Error(error.message, { cause: error });
}

/**
 * Retroactively applies an existing category sync rule: publishes every
 * non-archived product in that category (or its subcategories) that isn't
 * already listed on the rule's target store.
 */
export async function applyCategorySyncRuleNow(
  auth: SellerContext,
  workspaceId: string,
  ruleId: string,
): Promise<{ totalMatched: number; published: number; alreadyListed: number; failed: number; errors: string[] }> {
  const { data: rule, error: ruleErr } = await untyped(auth.db)
    .from("category_sync_rules")
    .select("id, category_id, store_id, is_active")
    .eq("id", ruleId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (ruleErr) throw new Error(ruleErr.message, { cause: ruleErr });
  if (!rule) throw new NotFoundError("Category rule not found.");

  // Include direct child subcategories of the rule's category.
  const { data: childCats } = await untyped(auth.db)
    .from("categories")
    .select("id")
    .eq("workspace_id", workspaceId)
    .eq("parent_id", rule.category_id);
  const categoryIds = [
    rule.category_id as string,
    ...((childCats ?? []) as Array<{ id: string }>).map((c) => c.id),
  ];

  const { data: products, error: prodErr } = await auth.db
    .from("products")
    .select("id, title")
    .eq("workspace_id", workspaceId)
    .neq("status", "archived")
    .overlaps("category_ids", categoryIds)
    .limit(100);
  if (prodErr) throw new Error(prodErr.message, { cause: prodErr });

  const productList = (products ?? []) as Array<{ id: string; title: string }>;
  let published = 0;
  let alreadyListed = 0;
  let failed = 0;
  const errors: string[] = [];

  for (const product of productList) {
    try {
      await publishProductToStore(auth, workspaceId, product.id, rule.store_id as string);
      published += 1;
    } catch (err) {
      if (err instanceof ConflictError) {
        alreadyListed += 1;
      } else {
        failed += 1;
        errors.push(`${product.title}: ${err instanceof Error ? err.message : "Could not publish."}`);
      }
    }
  }

  return {
    totalMatched: productList.length,
    published,
    alreadyListed,
    failed,
    errors: errors.slice(0, 5),
  };
}

/** Partner catalog sharing CRUD (with instant revoke). */
export async function listPartnerShares(auth: SellerContext, workspaceId: string) {
  const { data, error } = await untyped(auth.db)
    .from("partner_catalog_shares")
    .select("id, owner_workspace_id, partner_email, permission, category_id, product_id, revoked_at, created_at")
    .eq("owner_workspace_id", workspaceId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message, { cause: error });
  return data ?? [];
}

export async function createPartnerShare(
  auth: SellerContext,
  input: {
    workspaceId: string;
    partnerEmail: string;
    permission: "view_only" | "auto_sync";
    categoryId?: string | null;
    productId?: string | null;
  },
) {
  const { data, error } = await untyped(auth.db)
    .from("partner_catalog_shares")
    .insert({
      owner_workspace_id: input.workspaceId,
      owner_seller_id: auth.sellerId,
      partner_email: input.partnerEmail.trim().toLowerCase(),
      permission: input.permission,
      category_id: input.categoryId ?? null,
      product_id: input.productId ?? null,
    })
    .select("id, owner_workspace_id, partner_email, permission, category_id, product_id, revoked_at, created_at")
    .single();
  if (error) throw new Error(error.message, { cause: error });
  return data;
}

export async function revokePartnerShare(auth: SellerContext, workspaceId: string, shareId: string) {
  const { error } = await untyped(auth.db)
    .from("partner_catalog_shares")
    .update({ revoked_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", shareId)
    .eq("owner_workspace_id", workspaceId);
  if (error) throw new Error(error.message, { cause: error });
}
