import { randomUUID } from "node:crypto";

import type {
  ConnectStoreInput,
  StoreImportSummary,
  StoreProvider,
  StoreSummary,
  SyncLog,
} from "@pakcommerce/shared";
import {
  buildCredentialHint,
  createStoreConnector,
  registerShopifyWebhooks,
  registerWooCommerceWebhooks,
  StoreConnectorError,
  type NormalizedExternalProduct,
  type StoreCredentials,
} from "@pakcommerce/integrations/stores";

import { ConflictError, NotFoundError, ValidationError } from "../lib/http-errors.js";
import { createApiSupabaseAdminClient } from "../lib/supabase.js";
import { mirrorExternalImageToStorage } from "../lib/storage.js";
import type { SellerContext } from "../middleware/seller-context.js";
import { createProduct } from "../products/product-service.js";
import { slugifyTitle } from "../products/product-slug.js";
import { buildShopifyConnectorOptions } from "./connector-options.js";
import {
  createStoreCredentialsSecret,
  deleteVaultSecret,
  readStoreCredentialsSecret,
  readVaultSecret,
} from "./credential-vault.js";
import { resolveApiPublicUrl } from "./shopify-oauth-service.js";
import { applyInboundStoreStock } from "./store-inbound.js";

const STORE_PUBLIC_COLUMNS =
  "id, workspace_id, provider, name, store_url, status, credential_hint, product_count, variant_count, order_count, last_synced_at, last_sync_error, created_at, updated_at";

const SYNC_LOG_COLUMNS =
  "id, store_id, workspace_id, provider, status, fetched_count, created_count, updated_count, skipped_count, error_summary, started_at, finished_at";

interface StoreRow {
  id: string;
  workspace_id: string;
  provider: StoreProvider;
  name: string;
  store_url: string;
  status: StoreSummary["status"];
  credential_hint: string | null;
  product_count: number;
  variant_count: number;
  order_count: number;
  last_synced_at: string | null;
  last_sync_error: string | null;
  created_at: string;
  updated_at: string;
}

interface SyncLogRow {
  id: string;
  store_id: string;
  workspace_id: string;
  provider: StoreProvider;
  status: SyncLog["status"];
  fetched_count: number;
  created_count: number;
  updated_count: number;
  skipped_count: number;
  error_summary: string | null;
  started_at: string;
  finished_at: string | null;
}

function mapStore(row: StoreRow): StoreSummary {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    provider: row.provider,
    name: row.name,
    storeUrl: row.store_url,
    status: row.status,
    credentialHint: row.credential_hint,
    productCount: row.product_count,
    variantCount: row.variant_count ?? 0,
    orderCount: row.order_count,
    lastSyncedAt: row.last_synced_at,
    lastSyncError: row.last_sync_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSyncLog(row: SyncLogRow): SyncLog {
  return {
    id: row.id,
    storeId: row.store_id,
    workspaceId: row.workspace_id,
    provider: row.provider,
    status: row.status,
    fetchedCount: row.fetched_count,
    createdCount: row.created_count,
    updatedCount: row.updated_count,
    skippedCount: row.skipped_count,
    errorSummary: row.error_summary,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

// Until `database.types.ts` is regenerated after pushing the new migration,
// narrow untyped access to this single helper.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function untyped(client: unknown): any {
  return client;
}

function toStoreCredentials(input: ConnectStoreInput): StoreCredentials {
  if (input.provider === "shopify") {
    return { provider: "shopify", credentials: input.credentials };
  }
  if (input.provider === "woocommerce") {
    return { provider: "woocommerce", credentials: input.credentials };
  }
  return { provider: "mock", credentials: input.credentials };
}

function handleConnectorError(error: unknown): never {
  if (error instanceof StoreConnectorError) {
    if (error.code === "auth_failed" || error.code === "invalid_response") {
      throw new ValidationError(error.message);
    }
    throw new Error(error.message, { cause: error });
  }
  throw error;
}

async function assertStoreOwned(auth: SellerContext, workspaceId: string, storeId: string): Promise<StoreRow> {
  const { data, error } = await untyped(auth.db)
    .from("connected_stores")
    .select(STORE_PUBLIC_COLUMNS)
    .eq("id", storeId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (error) throw new Error(error.message, { cause: error });
  if (!data) throw new NotFoundError("Store not found.");
  return data as StoreRow;
}

async function loadStoreCredentials(storeId: string, workspaceId: string): Promise<StoreCredentials> {
  const admin = createApiSupabaseAdminClient();
  const { data, error } = await untyped(admin)
    .from("connected_stores")
    .select("credentials_secret_id")
    .eq("id", storeId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (error) throw new Error(error.message, { cause: error });
  if (!data?.credentials_secret_id) throw new NotFoundError("Store credentials not found.");
  return readStoreCredentialsSecret(data.credentials_secret_id as string);
}

export { buildShopifyConnectorOptions } from "./connector-options.js";

export async function listStores(auth: SellerContext, workspaceId: string): Promise<StoreSummary[]> {
  const { data, error } = await untyped(auth.db)
    .from("connected_stores")
    .select(STORE_PUBLIC_COLUMNS)
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message, { cause: error });
  return ((data ?? []) as StoreRow[]).map(mapStore);
}

export async function listSyncLogs(
  auth: SellerContext,
  workspaceId: string,
  storeId?: string,
  limit = 30,
): Promise<SyncLog[]> {
  let query = untyped(auth.db)
    .from("store_sync_logs")
    .select(SYNC_LOG_COLUMNS)
    .eq("workspace_id", workspaceId)
    .order("started_at", { ascending: false })
    .limit(Math.min(100, Math.max(1, limit)));

  if (storeId) {
    query = query.eq("store_id", storeId);
  }
  const { data, error } = await query;
  if (error) throw new Error(error.message, { cause: error });
  return ((data ?? []) as SyncLogRow[]).map(mapSyncLog);
}

export async function connectStore(auth: SellerContext, input: ConnectStoreInput): Promise<StoreSummary> {
  // Verify the workspace belongs to this seller via RLS first.
  const { data: workspace, error: wsError } = await auth.db
    .from("workspaces")
    .select("id")
    .eq("id", input.workspaceId)
    .maybeSingle();
  if (wsError) throw new Error(wsError.message, { cause: wsError });
  if (!workspace) throw new NotFoundError("Workspace not found.");

  const payload = toStoreCredentials(input);
  const connector = createStoreConnector(input.storeUrl, payload);
  const info = await connector.verifyConnection().catch(handleConnectorError);

  if (
    (input.provider === "shopify" || input.provider === "woocommerce") &&
    info.currency !== "PKR"
  ) {
    throw new ValidationError(
      "Only stores whose currency is PKR can be connected (store currency: " +
        (info.currency ?? "unknown") +
        ").",
    );
  }

  const credentialHint = buildCredentialHint(payload);
  const name = input.name?.trim() || info.storeName || input.provider;

  const { data: existing } = await untyped(auth.db)
    .from("connected_stores")
    .select("id")
    .eq("workspace_id", input.workspaceId)
    .eq("provider", input.provider)
    .eq("store_url", input.storeUrl)
    .maybeSingle();
  if (existing) {
    throw new ConflictError("This store URL is already connected for this provider.");
  }

  const credentialsSecretId = await createStoreCredentialsSecret(
    payload,
    `store:${input.workspaceId}:${input.provider}:${randomUUID()}:credentials`,
  );

  const { data, error } = await untyped(auth.db)
    .from("connected_stores")
    .insert({
      workspace_id: input.workspaceId,
      seller_id: auth.sellerId,
      provider: input.provider,
      name,
      store_url: input.storeUrl,
      status: "connected",
      credentials_secret_id: credentialsSecretId,
      credential_hint: credentialHint,
      last_sync_error: null,
    })
    .select(STORE_PUBLIC_COLUMNS)
    .single();

  if (error) {
    await deleteVaultSecret(credentialsSecretId).catch(() => undefined);
    if (error.code === "23505") {
      throw new ConflictError("This store URL is already connected for this provider.");
    }
    throw new Error(error.message, { cause: error });
  }
  return mapStore(data as StoreRow);
}

export async function testStoreConnection(
  auth: SellerContext,
  workspaceId: string,
  storeId: string,
): Promise<StoreSummary> {
  const store = await assertStoreOwned(auth, workspaceId, storeId);
  const payload = await loadStoreCredentials(storeId, workspaceId);
  const connector = createStoreConnector(
    store.store_url,
    payload,
    fetch,
    buildShopifyConnectorOptions(storeId, workspaceId),
  );

  let nextStatus: StoreSummary["status"] = "connected";
  let lastError: string | null = null;
  try {
    await connector.verifyConnection();
  } catch (error) {
    nextStatus = "error";
    lastError = error instanceof Error ? error.message : "Connection check failed.";
  }

  const { data, error } = await untyped(auth.db)
    .from("connected_stores")
    .update({ status: nextStatus, last_sync_error: lastError, updated_at: new Date().toISOString() })
    .eq("id", storeId)
    .eq("workspace_id", workspaceId)
    .select(STORE_PUBLIC_COLUMNS)
    .single();
  if (error) throw new Error(error.message, { cause: error });
  return mapStore(data as StoreRow);
}

export async function disconnectStore(
  auth: SellerContext,
  workspaceId: string,
  storeId: string,
): Promise<void> {
  await assertStoreOwned(auth, workspaceId, storeId);
  const { error } = await untyped(auth.db)
    .from("connected_stores")
    .delete()
    .eq("id", storeId)
    .eq("workspace_id", workspaceId);
  if (error) throw new Error(error.message, { cause: error });
}

/** Re-registers all required webhook topics (including create/delete) for an existing store. */
export async function repairStoreWebhooks(
  auth: SellerContext,
  workspaceId: string,
  storeId: string,
  request?: import("express").Request,
): Promise<{ registered: string[]; failed: Array<{ topic: string; reason: string }> }> {
  const store = await assertStoreOwned(auth, workspaceId, storeId);
  if (store.provider === "mock") {
    return { registered: [], failed: [] };
  }

  const admin = createApiSupabaseAdminClient();
  const { data: secretRow } = await untyped(admin)
    .from("connected_stores")
    .select("credentials_secret_id, webhook_secret_id")
    .eq("id", storeId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();

  const payload = await readStoreCredentialsSecret(
    (secretRow as { credentials_secret_id?: string | null } | null)?.credentials_secret_id ?? null,
  );
  const baseUrl = resolveApiPublicUrl(request);

  if (store.provider === "shopify" && payload.provider === "shopify") {
    return registerShopifyWebhooks({
      storeUrl: store.store_url,
      accessToken: payload.credentials.accessToken,
      apiVersion: payload.credentials.apiVersion,
      callbackUrl: `${baseUrl}/api/v1/webhooks/shopify`,
    });
  }

  if (store.provider === "woocommerce" && payload.provider === "woocommerce") {
    const webhookSecretId =
      (secretRow as { webhook_secret_id?: string | null } | null)?.webhook_secret_id ?? null;
    const webhookSecret = webhookSecretId ? await readVaultSecret(webhookSecretId) : undefined;
    return registerWooCommerceWebhooks({
      storeUrl: store.store_url,
      consumerKey: payload.credentials.consumerKey,
      consumerSecret: payload.credentials.consumerSecret,
      callbackUrl: `${baseUrl}/api/v1/webhooks/woocommerce`,
      ...(webhookSecret ? { secret: webhookSecret } : {}),
    });
  }

  return { registered: [], failed: [] };
}

function buildImportErrorSummary(errors: string[]): string | null {
  if (errors.length === 0) return null;
  return errors.slice(0, 5).join(" | ").slice(0, 1000);
}

async function upsertPrimaryProductImage(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  store: StoreRow,
  sellerId: string,
  productId: string,
  product: NormalizedExternalProduct,
): Promise<void> {
  if (!product.imageUrl) return;
  const persistedUrl = await mirrorExternalImageToStorage(
    store.workspace_id,
    productId,
    product.imageUrl,
  );
  const { data: existingImages } = await db
    .from("product_images")
    .select("id, url, is_primary")
    .eq("product_id", productId)
    .eq("workspace_id", store.workspace_id);

  const images = (existingImages ?? []) as Array<{ id: string; url: string; is_primary: boolean }>;
  if (images.some((img) => img.url === persistedUrl)) return;

  const primary = images.find((img) => img.is_primary);
  if (primary) {
    await db
      .from("product_images")
      .update({ url: persistedUrl, alt_text: product.title.slice(0, 160) })
      .eq("id", primary.id);
    return;
  }

  await db.from("product_images").insert({
    product_id: productId,
    workspace_id: store.workspace_id,
    seller_id: sellerId,
    url: persistedUrl,
    alt_text: product.title.slice(0, 160),
    position: 0,
    is_primary: true,
    source: { provider: store.provider, externalId: product.externalId },
  });
}

/**
 * Pair store variants with an existing PakCommerce product's variants.
 * Prefer SKU, then title, then 1:1 leftover, then remaining by order.
 * Exported for unit tests.
 */
export function matchVariantsForStoreLink(
  external: Array<{ externalId: string; title: string; sku: string | null }>,
  central: Array<{ id: string; title: string; sku: string | null }>,
): Array<{ externalId: string; variantId: string }> {
  const unused = [...central];
  const pairs: Array<{ externalId: string; variantId: string }> = [];

  const take = (predicate: (row: (typeof central)[number]) => boolean) => {
    const index = unused.findIndex(predicate);
    if (index < 0) return null;
    return unused.splice(index, 1)[0] ?? null;
  };

  for (const ext of external) {
    const sku = ext.sku?.trim().toLowerCase() ?? "";
    const bySku =
      sku.length >= 2
        ? take((row) => (row.sku?.trim().toLowerCase() ?? "") === sku)
        : null;
    if (bySku) {
      pairs.push({ externalId: ext.externalId, variantId: bySku.id });
      continue;
    }

    const title = ext.title.trim().toLowerCase();
    const byTitle = title
      ? take((row) => row.title.trim().toLowerCase() === title)
      : null;
    if (byTitle) {
      pairs.push({ externalId: ext.externalId, variantId: byTitle.id });
    }
  }

  const unmatchedExt = external.filter(
    (ext) => !pairs.some((pair) => pair.externalId === ext.externalId),
  );
  if (unmatchedExt.length === 1 && unused.length === 1) {
    pairs.push({ externalId: unmatchedExt[0]!.externalId, variantId: unused[0]!.id });
    return pairs;
  }

  for (let i = 0; i < unmatchedExt.length && i < unused.length; i += 1) {
    pairs.push({ externalId: unmatchedExt[i]!.externalId, variantId: unused[i]!.id });
  }
  return pairs;
}

function buildExternalLinkRows(
  auth: SellerContext,
  store: StoreRow,
  product: NormalizedExternalProduct,
  nowIso: string,
  pairs: Array<{ externalId: string; variantId: string; productId: string }>,
) {
  const byExtId = new Map(product.variants.map((v) => [v.externalId, v]));
  return pairs
    .map((pair) => {
      const ext = byExtId.get(pair.externalId);
      if (!ext) return null;
      return {
        store_id: store.id,
        workspace_id: store.workspace_id,
        seller_id: auth.sellerId,
        external_product_id: product.externalId,
        external_variant_id: ext.externalId,
        external_inventory_item_id: ext.inventoryItemId ?? null,
        product_id: pair.productId,
        variant_id: pair.variantId,
        sync_enabled: true,
        last_synced_qty: ext.trackInventory ? Math.max(0, ext.quantityOnHand ?? 0) : null,
        last_synced_at: nowIso,
      };
    })
    .filter(Boolean);
}

/**
 * When a store product has no SKU match but the same slug already exists
 * (common after reconnect / null-SKU imports), link instead of creating a duplicate.
 */
async function linkExternalProductBySlug(
  auth: SellerContext,
  store: StoreRow,
  product: NormalizedExternalProduct,
  nowIso: string,
): Promise<boolean> {
  const slug = slugifyTitle(product.title);
  const { data: existing } = await untyped(auth.db)
    .from("products")
    .select("id")
    .eq("workspace_id", store.workspace_id)
    .eq("slug", slug)
    .maybeSingle();
  if (!existing?.id) return false;

  const { data: centralVariants } = await untyped(auth.db)
    .from("product_variants")
    .select("id, title, sku")
    .eq("workspace_id", store.workspace_id)
    .eq("product_id", existing.id)
    .order("position", { ascending: true });

  const pairs = matchVariantsForStoreLink(
    product.variants.map((v) => ({
      externalId: v.externalId,
      title: v.title,
      sku: v.sku,
    })),
    (centralVariants ?? []) as Array<{ id: string; title: string; sku: string | null }>,
  );
  if (pairs.length === 0) return false;

  const links = buildExternalLinkRows(
    auth,
    store,
    product,
    nowIso,
    pairs.map((pair) => ({ ...pair, productId: existing.id as string })),
  );
  if (links.length === 0) return false;

  const { error: upsertErr } = await untyped(auth.db)
    .from("product_external_links")
    .upsert(links, {
      onConflict: "store_id,external_product_id,external_variant_id",
    });
  if (upsertErr) {
    console.warn(`[store-service] Failed to link external product by slug:`, upsertErr.message);
    return false;
  }
  return true;
}

/**
 * Import one already-normalized store product (used by seller "Allow" on
 * inbound offers and by full-store Import).
 */
export async function importNormalizedExternalProduct(
  auth: SellerContext,
  workspaceId: string,
  storeId: string,
  product: NormalizedExternalProduct,
): Promise<"created" | "updated" | "skipped"> {
  const store = await assertStoreOwned(auth, workspaceId, storeId);
  return upsertExternalProduct(auth, store, product);
}

/** Matches imported category names to workspace categories, creating missing ones cleanly. */
async function ensureWorkspaceCategories(
  auth: SellerContext,
  workspaceId: string,
  names: string[] | undefined,
): Promise<string[]> {
  const cleaned = [...new Set((names ?? []).map((n) => n.trim()).filter(Boolean))];
  if (cleaned.length === 0) return [];

  const { data: existingRows } = await untyped(auth.db)
    .from("categories")
    .select("id, name, slug")
    .eq("workspace_id", workspaceId);

  const bySlug = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const row of (existingRows ?? []) as Array<{ id: string; name: string; slug: string }>) {
    bySlug.set(row.slug.toLowerCase(), row.id);
    byName.set(row.name.trim().toLowerCase(), row.id);
  }

  const ids: string[] = [];
  for (const name of cleaned) {
    const slug = slugifyTitle(name);
    const existingId = byName.get(name.toLowerCase()) ?? bySlug.get(slug);
    if (existingId) {
      ids.push(existingId);
      continue;
    }

    const { data: inserted, error } = await untyped(auth.db)
      .from("categories")
      .insert({
        workspace_id: workspaceId,
        seller_id: auth.sellerId,
        name: name.slice(0, 120),
        slug: slug.slice(0, 150),
        channel_mappings: {},
      })
      .select("id")
      .maybeSingle();

    if (!error && inserted?.id) {
      const newId = inserted.id as string;
      bySlug.set(slug, newId);
      byName.set(name.toLowerCase(), newId);
      ids.push(newId);
    }
  }

  return [...new Set(ids)];
}

async function upsertExternalProduct(
  auth: SellerContext,
  store: StoreRow,
  product: NormalizedExternalProduct,
  allowRelink = true,
): Promise<"created" | "updated" | "skipped"> {
  if (product.variants.length === 0) return "skipped";
  const nowIso = new Date().toISOString();
  const providerLabel =
    store.provider === "shopify"
      ? "Shopify"
      : store.provider === "woocommerce"
        ? "WooCommerce"
        : "Demo Store";

  const { data: existingLinks } = await untyped(auth.db)
    .from("product_external_links")
    .select("id, product_id, variant_id, external_variant_id, sync_enabled")
    .eq("store_id", store.id)
    .eq("external_product_id", product.externalId);

  const linkList = (existingLinks ?? []) as Array<{
    id: string;
    product_id: string;
    variant_id: string;
    external_variant_id: string;
    sync_enabled: boolean;
  }>;

  const importedCategoryIds = await ensureWorkspaceCategories(
    auth,
    store.workspace_id,
    product.categories,
  );

  if (linkList.length > 0) {
    const productId = linkList[0]!.product_id;
    let mergedCategoryIds: string[] | undefined;
    if (importedCategoryIds.length > 0) {
      const { data: existingProd } = await auth.db
        .from("products")
        .select("category_ids")
        .eq("id", productId)
        .eq("workspace_id", store.workspace_id)
        .maybeSingle();
      const currentIds = (existingProd?.category_ids as string[] | null) ?? [];
      mergedCategoryIds = [...new Set([...currentIds, ...importedCategoryIds])];
    }

    await auth.db
      .from("products")
      .update({
        title: product.title,
        description: product.description,
        status: product.status,
        tags: product.tags,
        ...(mergedCategoryIds ? { category_ids: mergedCategoryIds } : {}),
      })
      .eq("id", productId)
      .eq("workspace_id", store.workspace_id);

    const linkByExtVariant = new Map(linkList.map((l) => [l.external_variant_id, l]));

    for (const ext of product.variants) {
      const link = linkByExtVariant.get(ext.externalId);
      if (!link) continue;
      const variantId = link.variant_id;

      const nextQty = ext.trackInventory ? Math.max(0, ext.quantityOnHand ?? 0) : null;

      await untyped(auth.db)
        .from("product_variants")
        .update({
          title: ext.title,
          sku: ext.sku,
          price_amount_minor: ext.priceAmountMinor,
          compare_at_price_amount_minor: ext.compareAtAmountMinor,
          track_inventory: ext.trackInventory,
        })
        .eq("id", variantId)
        .eq("workspace_id", store.workspace_id);

      await untyped(auth.db)
        .from("product_external_links")
        .update({
          external_inventory_item_id: ext.inventoryItemId ?? null,
          updated_at: nowIso,
        })
        .eq("id", link.id);

      if (link.sync_enabled && ext.trackInventory && nextQty !== null) {
        await applyInboundStoreStock({
          linkId: link.id,
          storeId: store.id,
          workspaceId: store.workspace_id,
          sellerId: auth.sellerId,
          productId,
          variantId,
          storeQty: nextQty,
          note: `Stock synced from ${providerLabel}`,
        });
      }
    }

    await upsertPrimaryProductImage(untyped(auth.db), store, auth.sellerId, productId, product);
    return "updated";
  }

  // Automatic SKU Linking Across Stores: if a variant SKU already exists in this workspace,
  // link this external store listing to that central product instead of creating a duplicate.
  const skus = product.variants
    .map((v) => v.sku?.trim() || "")
    .filter((s) => s.length >= 2);
  if (skus.length > 0) {
    const { data: skuMatches } = await untyped(auth.db)
      .from("product_variants")
      .select("id, product_id, sku")
      .eq("workspace_id", store.workspace_id)
      .in("sku", skus);

    const bySku = new Map<string, { id: string; product_id: string }>();
    for (const row of (skuMatches ?? []) as Array<{ id: string; product_id: string; sku: string | null }>) {
      if (row.sku) bySku.set(row.sku.trim().toLowerCase(), { id: row.id, product_id: row.product_id });
    }

    const skuLinks = product.variants
      .map((ext) => {
        const key = ext.sku?.trim().toLowerCase() || "";
        const match = key ? bySku.get(key) : undefined;
        if (!match) return null;
        return {
          store_id: store.id,
          workspace_id: store.workspace_id,
          seller_id: auth.sellerId,
          external_product_id: product.externalId,
          external_variant_id: ext.externalId,
          external_inventory_item_id: ext.inventoryItemId ?? null,
          product_id: match.product_id,
          variant_id: match.id,
          sync_enabled: true,
          last_synced_qty: ext.trackInventory ? Math.max(0, ext.quantityOnHand ?? 0) : null,
          last_synced_at: nowIso,
        };
      })
      .filter(Boolean);

    if (skuLinks.length > 0 && allowRelink) {
      const { error: skuUpsertErr } = await untyped(auth.db)
        .from("product_external_links")
        .upsert(skuLinks, {
          onConflict: "store_id,external_product_id,external_variant_id",
        });
      if (skuUpsertErr) {
        console.warn(`[store-service] Failed to link external product by SKU:`, skuUpsertErr.message);
      } else {
        // Re-enter once so title/price/stock refresh through the linked path.
        return upsertExternalProduct(auth, store, product, false);
      }
    }
  }

  // Null/empty SKUs are common on Woo/Shopify demos. Match by slug so reconnect
  // and second-store imports don't die on "slug already used".
  if (allowRelink && (await linkExternalProductBySlug(auth, store, product, nowIso))) {
    return upsertExternalProduct(auth, store, product, false);
  }

  try {
    const created = await createProduct(auth, {
      workspaceId: store.workspace_id,
      title: product.title,
      description: product.description,
      status: product.status,
      tags: product.tags,
      categoryIds: importedCategoryIds,
      options: [],
      images: product.imageUrl
        ? [
            {
              url: product.imageUrl,
              altText: product.title.slice(0, 160),
              position: 0,
              isPrimary: true,
              source: { provider: store.provider, externalId: product.externalId },
            },
          ]
        : [],
      variants: product.variants.map((v, index) => {
        const quantityOnHand = v.trackInventory ? (v.quantityOnHand ?? 0) : null;
        const lowStockThreshold = 3;
        return {
          title: v.title,
          sku: v.sku,
          barcode: null,
          price: { amountMinor: v.priceAmountMinor, currency: "PKR" },
          compareAtPrice:
            v.compareAtAmountMinor !== null
              ? { amountMinor: v.compareAtAmountMinor, currency: "PKR" }
              : null,
          optionValues: [],
          inventory: {
            trackInventory: v.trackInventory,
            quantityOnHand,
            lowStockThreshold,
            state: !v.trackInventory
              ? ("untracked" as const)
              : quantityOnHand === null || quantityOnHand <= 0
                ? ("out_of_stock" as const)
                : quantityOnHand <= lowStockThreshold
                  ? ("low_stock" as const)
                  : ("in_stock" as const),
          },
          position: index,
          status: "active" as const,
        };
      }),
    });

    const links = created.variants
      .map((variant, index) => {
        const ext = product.variants[index];
        if (!ext) return null;
        return {
          store_id: store.id,
          workspace_id: store.workspace_id,
          seller_id: auth.sellerId,
          external_product_id: product.externalId,
          external_variant_id: ext.externalId,
          external_inventory_item_id: ext.inventoryItemId ?? null,
          product_id: created.id,
          variant_id: variant.id,
          sync_enabled: true,
          last_synced_qty: ext.trackInventory ? Math.max(0, ext.quantityOnHand ?? 0) : null,
          last_synced_at: nowIso,
        };
      })
      .filter(Boolean);

    if (links.length > 0) {
      await untyped(auth.db).from("product_external_links").insert(links);
    }
    return "created";
  } catch (error) {
    // Race / alternate slug source: if create still conflicts, try slug link once.
    if (!(error instanceof ConflictError)) throw error;
    if (!(await linkExternalProductBySlug(auth, store, product, nowIso))) throw error;
    return upsertExternalProduct(auth, store, product);
  }
}

/**
 * Runs a product sync on behalf of a verified server flow (e.g., Shopify OAuth callback)
 * where the caller already verified workspace/seller ownership via a single-use state nonce.
 */
export async function syncStoreProductsByService(
  storeId: string,
  workspaceId: string,
  sellerId: string,
): Promise<StoreImportSummary> {
  const admin = createApiSupabaseAdminClient();
  const serviceAuth = {
    db: admin,
    sellerId,
  } as unknown as SellerContext;
  return syncStoreProducts(serviceAuth, workspaceId, storeId);
}

export async function syncStoreProducts(
  auth: SellerContext,
  workspaceId: string,
  storeId: string,
): Promise<StoreImportSummary> {
  const store = await assertStoreOwned(auth, workspaceId, storeId);
  const payload = await loadStoreCredentials(storeId, workspaceId);
  const connector = createStoreConnector(
    store.store_url,
    payload,
    fetch,
    buildShopifyConnectorOptions(storeId, workspaceId),
  );

  const startedAt = new Date().toISOString();
  const { data: runningLog, error: logErr } = await untyped(auth.db)
    .from("store_sync_logs")
    .insert({
      store_id: store.id,
      workspace_id: store.workspace_id,
      seller_id: auth.sellerId,
      provider: store.provider,
      status: "running",
      started_at: startedAt,
    })
    .select(SYNC_LOG_COLUMNS)
    .single();
  if (logErr) throw new Error(logErr.message, { cause: logErr });

  let fetchedCount = 0;
  let createdCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;
  const errors: string[] = [];

  try {
    const externalProducts = await connector.fetchProducts({ limit: 200 });
    fetchedCount = externalProducts.length;

    for (const product of externalProducts) {
      try {
        const outcome = await upsertExternalProduct(auth, store, product);
        if (outcome === "created") createdCount += 1;
        else if (outcome === "updated") updatedCount += 1;
        else skippedCount += 1;
      } catch (error) {
        skippedCount += 1;
        const msg = error instanceof Error ? error.message : "Import failed.";
        errors.push(`${product.title}: ${msg}`);
      }
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Could not fetch products.";
    errors.push(msg);
  }

  const finishedAt = new Date().toISOString();
  const status: SyncLog["status"] =
    fetchedCount === 0 && errors.length > 0
      ? "failed"
      : errors.length > 0
        ? "partial"
        : "succeeded";
  const errorSummary = buildImportErrorSummary(errors);

  const { data: finalLog, error: finLogErr } = await untyped(auth.db)
    .from("store_sync_logs")
    .update({
      status,
      fetched_count: fetchedCount,
      created_count: createdCount,
      updated_count: updatedCount,
      skipped_count: skippedCount,
      error_summary: errorSummary,
      finished_at: finishedAt,
    })
    .eq("id", (runningLog as SyncLogRow).id)
    .select(SYNC_LOG_COLUMNS)
    .single();
  if (finLogErr) throw new Error(finLogErr.message, { cause: finLogErr });

  const { data: linkRows } = await untyped(auth.db)
    .from("product_external_links")
    .select("product_id, variant_id")
    .eq("store_id", store.id);
  const allLinks = (linkRows ?? []) as Array<{ product_id: string; variant_id: string }>;
  const distinctProducts = new Set(allLinks.map((row) => row.product_id)).size;
  const totalVariants = allLinks.length;

  const { data: updatedStore, error: storeErr } = await untyped(auth.db)
    .from("connected_stores")
    .update({
      status: status === "failed" ? "error" : "connected",
      product_count: distinctProducts,
      variant_count: totalVariants,
      last_synced_at: finishedAt,
      last_sync_error: errorSummary,
      updated_at: finishedAt,
    })
    .eq("id", store.id)
    .eq("workspace_id", store.workspace_id)
    .select(STORE_PUBLIC_COLUMNS)
    .single();
  if (storeErr) throw new Error(storeErr.message, { cause: storeErr });

  return {
    store: mapStore(updatedStore as StoreRow),
    log: mapSyncLog(finalLog as SyncLogRow),
  };
}
