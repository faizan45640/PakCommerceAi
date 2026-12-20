import {
  createStoreConnector,
  decryptStoreCredentials,
  type StoreCredentials,
} from "@pakcommerce/integrations/stores";

import { ConflictError, NotFoundError } from "../lib/http-errors.js";
import { createApiSupabaseAdminClient } from "../lib/supabase.js";
import type { SellerContext } from "../middleware/seller-context.js";
import { buildShopifyConnectorOptions } from "./store-service.js";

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
        .select("id, name, store_url, provider, credentials_enc")
        .eq("id", storeId)
        .eq("workspace_id", workspaceId)
        .maybeSingle(),
      auth.db
        .from("products")
        .select("id, title, description, status, tags")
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

  const payload: StoreCredentials = decryptStoreCredentials(store.credentials_enc as string);
  const connector = createStoreConnector(
    store.store_url as string,
    payload,
    fetch,
    buildShopifyConnectorOptions(storeId, workspaceId),
  );

  const published = await connector.createProduct({
    title: product.title,
    description: product.description,
    status: product.status as "active" | "draft" | "archived",
    tags: product.tags ?? [],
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
      last_synced_at: nowIso,
    })),
  );

  return { externalProductId: published.externalProductId, storeName: store.name as string };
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
    await untyped(admin)
      .from("product_variants")
      .update({ quantity_on_hand: externalQty, track_inventory: true })
      .eq("id", link.variant_id)
      .eq("workspace_id", workspaceId);

    if (centralQty !== externalQty) {
      await untyped(admin).from("stock_movements").insert({
        workspace_id: workspaceId,
        seller_id: auth.sellerId,
        product_id: link.product_id,
        variant_id: link.variant_id,
        reason: "correction",
        quantity_delta: externalQty - centralQty,
        before_quantity_on_hand: centralQty,
        after_quantity_on_hand: externalQty,
        note: "Resolved conflict: kept store stock value",
      });
    }

    await untyped(admin)
      .from("product_external_links")
      .update({
        conflict_external_qty: null,
        conflict_detected_at: null,
        last_synced_at: nowIso,
        updated_at: nowIso,
      })
      .eq("id", link.id);

    return { message: `Updated PakCommerce stock to ${externalQty}.` };
  }

  // keep_central: push central stock to the connected store.
  const { data: store } = await untyped(admin)
    .from("connected_stores")
    .select("id, name, store_url, credentials_enc")
    .eq("id", link.store_id)
    .maybeSingle();
  if (!store) throw new NotFoundError("Connected store not found.");

  const payload: StoreCredentials = decryptStoreCredentials(store.credentials_enc as string);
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
      last_synced_at: nowIso,
      updated_at: nowIso,
    })
    .eq("id", link.id);

  return { message: `Updated ${store.name as string} stock to ${centralQty}.` };
}

/** Pushes title, description, status, or tag edits outbound to all enabled linked stores (non-blocking). */
export async function pushProductEditsToConnectedStores(
  workspaceId: string,
  productId: string,
  patch: {
    title?: string;
    description?: string | null;
    status?: "active" | "draft" | "archived";
    tags?: string[];
  },
): Promise<void> {
  try {
    const admin = createApiSupabaseAdminClient();
    const { data: links } = await untyped(admin)
      .from("product_external_links")
      .select("store_id, external_product_id, sync_enabled")
      .eq("workspace_id", workspaceId)
      .eq("product_id", productId)
      .eq("sync_enabled", true);

    const seen = new Set<string>();
    const targets: Array<{ storeId: string; externalProductId: string }> = [];
    for (const row of (links ?? []) as Array<{
      store_id: string;
      external_product_id: string;
      sync_enabled: boolean;
    }>) {
      const key = `${row.store_id}:${row.external_product_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      targets.push({ storeId: row.store_id, externalProductId: row.external_product_id });
    }
    if (targets.length === 0) return;

    const { data: stores } = await untyped(admin)
      .from("connected_stores")
      .select("id, store_url, credentials_enc")
      .in("id", [...new Set(targets.map((t) => t.storeId))]);

    const storeById = new Map<string, { id: string; store_url: string; credentials_enc: string }>();
    for (const s of (stores ?? []) as Array<{ id: string; store_url: string; credentials_enc: string }>) {
      storeById.set(s.id, s);
    }

    const nowIso = new Date().toISOString();
    for (const target of targets) {
      const store = storeById.get(target.storeId);
      if (!store) continue;
      try {
        const payload = decryptStoreCredentials(store.credentials_enc);
        const connector = createStoreConnector(
          store.store_url,
          payload,
          fetch,
          buildShopifyConnectorOptions(store.id, workspaceId),
        );
        await connector.updateProduct({
          externalProductId: target.externalProductId,
          ...patch,
        });
        await untyped(admin)
          .from("product_external_links")
          .update({ last_synced_at: nowIso, updated_at: nowIso })
          .eq("store_id", store.id)
          .eq("product_id", productId);
      } catch (err) {
        console.warn(`[channel-sync] Outbound product edit warning (${store.id}):`, err);
      }
    }
  } catch (err) {
    console.error("[channel-sync] Outbound product edit failed:", err);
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
