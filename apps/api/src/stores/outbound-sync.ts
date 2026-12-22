import { randomUUID } from "node:crypto";

import { createStoreConnector } from "@pakcommerce/integrations/stores";

import { createApiSupabaseAdminClient } from "../lib/supabase.js";
import { enqueueProductEditJob, enqueuePushStockJob } from "../queue/store-sync-queue.js";
import { buildShopifyConnectorOptions } from "./connector-options.js";
import { readStoreCredentialsSecret } from "./credential-vault.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function untyped(client: unknown): any {
  return client;
}

export interface ProductEditVariantPatch {
  externalVariantId?: string;
  variantId?: string;
  priceAmountMinor?: number;
  sku?: string | null;
}

export interface ProductEditPatch {
  title?: string;
  description?: string | null;
  status?: "active" | "draft" | "archived";
  tags?: string[];
  categories?: string[];
  imageUrls?: string[];
  variants?: ProductEditVariantPatch[];
}

export interface PushStockSkipReasons {
  notListed: number;
  paused: number;
  conflict: number;
  untracked: number;
}

export interface PushStockInput {
  workspaceId: string;
  variantIds: string[];
  storeIds?: string[];
  excludeStoreIds?: string[];
}

export interface PushStockResult {
  updated: number;
  skipped: number;
  failed: number;
  skipReasons: PushStockSkipReasons;
  errors: string[];
  failedStoreIds: string[];
}

export interface PushProductEditsInput {
  workspaceId: string;
  productId: string;
  patch: ProductEditPatch;
  excludeStoreIds?: string[];
}

export interface PushProductEditsResult {
  updated: number;
  failed: number;
  errors: string[];
}

interface StoreSyncStat {
  total: number;
  updated: number;
  skipped: number;
  failed: number;
  errors: string[];
}

interface StoreRow {
  id: string;
  name: string;
  store_url: string;
  provider: "shopify" | "woocommerce" | "mock";
  credentials_secret_id: string | null;
  seller_id: string;
}

function buildErrorSummary(errors: string[]): string | null {
  if (errors.length === 0) return null;
  return errors.slice(0, 5).join(" | ").slice(0, 1000);
}

async function writeOutboundSyncLogs(
  workspaceId: string,
  stores: Map<string, StoreRow>,
  stats: Map<string, StoreSyncStat>,
  startedAt: string,
): Promise<void> {
  const admin = createApiSupabaseAdminClient();
  const finishedAt = new Date().toISOString();

  for (const [storeId, stat] of stats) {
    const store = stores.get(storeId);
    if (!store) continue;
    const status =
      stat.failed > 0 && stat.updated === 0
        ? "failed"
        : stat.failed > 0
          ? "partial"
          : "succeeded";
    try {
      await untyped(admin).from("store_sync_logs").insert({
        store_id: store.id,
        workspace_id: workspaceId,
        seller_id: store.seller_id,
        provider: store.provider,
        status,
        fetched_count: stat.total,
        created_count: 0,
        updated_count: stat.updated,
        skipped_count: stat.skipped,
        error_summary: buildErrorSummary(stat.errors),
        started_at: startedAt,
        finished_at: finishedAt,
      });
    } catch (error) {
      console.warn(`[outbound-sync] Could not write sync log for store ${store.id}:`, error);
    }
  }
}

function ensureStat(stats: Map<string, StoreSyncStat>, storeId: string): StoreSyncStat {
  let stat = stats.get(storeId);
  if (!stat) {
    stat = { total: 0, updated: 0, skipped: 0, failed: 0, errors: [] };
    stats.set(storeId, stat);
  }
  return stat;
}

/**
 * Pushes the current central quantity of the given variants to every enabled
 * linked store, always reading stock at execution time. Skips links with a
 * pending conflict so an automatic push cannot silently overwrite the store
 * side before the seller resolves it (UC-05).
 */
export async function pushStockToStores(input: PushStockInput): Promise<PushStockResult> {
  const variantIds = [...new Set(input.variantIds)];
  const emptySkipReasons: PushStockSkipReasons = {
    notListed: 0,
    paused: 0,
    conflict: 0,
    untracked: 0,
  };
  if (variantIds.length === 0) {
    return {
      updated: 0,
      skipped: 0,
      failed: 0,
      skipReasons: emptySkipReasons,
      errors: [],
      failedStoreIds: [],
    };
  }

  const startedAt = new Date().toISOString();
  const admin = createApiSupabaseAdminClient();
  const excluded = new Set(input.excludeStoreIds ?? []);

  const { data: variantRows } = await untyped(admin)
    .from("product_variants")
    .select("id, title, track_inventory, quantity_on_hand")
    .eq("workspace_id", input.workspaceId)
    .in("id", variantIds);

  const variantById = new Map<
    string,
    { id: string; title: string; track_inventory: boolean; quantity_on_hand: number | null }
  >();
  for (const row of (variantRows ?? []) as Array<{
    id: string;
    title: string;
    track_inventory: boolean;
    quantity_on_hand: number | null;
  }>) {
    variantById.set(row.id, row);
  }

  let linkQuery = untyped(admin)
    .from("product_external_links")
    .select(
      "id, store_id, variant_id, external_product_id, external_variant_id, external_inventory_item_id, external_location_id, sync_enabled, conflict_external_qty",
    )
    .eq("workspace_id", input.workspaceId)
    .in("variant_id", variantIds);
  if (input.storeIds && input.storeIds.length > 0) {
    linkQuery = linkQuery.in("store_id", input.storeIds);
  }

  const { data: links } = await linkQuery;
  const allLinkRows = ((links ?? []) as Array<{
    id: string;
    store_id: string;
    variant_id: string;
    external_product_id: string;
    external_variant_id: string;
    external_inventory_item_id: string | null;
    external_location_id: string | null;
    sync_enabled: boolean;
    conflict_external_qty: number | null;
  }>).filter((link) => !excluded.has(link.store_id));

  const skipReasons: PushStockSkipReasons = { ...emptySkipReasons };

  if (allLinkRows.length === 0) {
    skipReasons.notListed = variantIds.length;
    return {
      updated: 0,
      skipped: variantIds.length,
      failed: 0,
      skipReasons,
      errors: [],
      failedStoreIds: [],
    };
  }

  const linkRows = allLinkRows.filter((link) => {
    if (!link.sync_enabled) {
      skipReasons.paused += 1;
      return false;
    }
    return true;
  });

  if (linkRows.length === 0) {
    return {
      updated: 0,
      skipped: skipReasons.paused,
      failed: 0,
      skipReasons,
      errors: [],
      failedStoreIds: [],
    };
  }

  const targetStoreIds = [...new Set(linkRows.map((l) => l.store_id))];
  const { data: storeRows } = await untyped(admin)
    .from("connected_stores")
    .select("id, name, store_url, provider, credentials_secret_id, seller_id")
    .eq("workspace_id", input.workspaceId)
    .in("id", targetStoreIds);

  const stores = new Map<string, StoreRow>();
  for (const store of (storeRows ?? []) as StoreRow[]) {
    stores.set(store.id, store);
  }

  const stats = new Map<string, StoreSyncStat>();
  const allErrors: string[] = [];
  let updated = 0;
  let skipped = skipReasons.paused;
  let failed = 0;
  const nowIso = new Date().toISOString();

  for (const link of linkRows) {
    const stat = ensureStat(stats, link.store_id);
    stat.total += 1;
    const variant = variantById.get(link.variant_id);
    const store = stores.get(link.store_id);

    if (link.conflict_external_qty !== null) {
      skipped += 1;
      skipReasons.conflict += 1;
      stat.skipped += 1;
      continue;
    }

    if (!store || !variant || !variant.track_inventory || variant.quantity_on_hand === null) {
      skipped += 1;
      if (!variant || !variant.track_inventory || variant.quantity_on_hand === null) {
        skipReasons.untracked += 1;
      } else {
        skipReasons.notListed += 1;
      }
      stat.skipped += 1;
      continue;
    }

    const quantity = Math.max(0, Math.round(variant.quantity_on_hand));

    try {
      const payload = await readStoreCredentialsSecret(store.credentials_secret_id);
      const connector = createStoreConnector(
        store.store_url,
        payload,
        fetch,
        buildShopifyConnectorOptions(store.id, input.workspaceId),
      );
      const result = await connector.updateInventory({
        externalProductId: link.external_product_id,
        externalVariantId: link.external_variant_id,
        externalInventoryItemId: link.external_inventory_item_id,
        externalLocationId: link.external_location_id,
        quantity,
      });

      await untyped(admin)
        .from("product_external_links")
        .update({
          ...(result.externalLocationId ? { external_location_id: result.externalLocationId } : {}),
          last_synced_at: nowIso,
          last_synced_qty: quantity,
          updated_at: nowIso,
        })
        .eq("id", link.id);

      updated += 1;
      stat.updated += 1;
    } catch (error) {
      failed += 1;
      stat.failed += 1;
      const msg = error instanceof Error ? error.message : "Could not update stock.";
      const full = `${store.name} (${variant.title}): ${msg}`;
      stat.errors.push(full);
      allErrors.push(full);
    }
  }

  await writeOutboundSyncLogs(input.workspaceId, stores, stats, startedAt);

  const failedStoreIds = [
    ...new Set(
      [...stats.entries()].filter(([, stat]) => stat.failed > 0).map(([storeId]) => storeId),
    ),
  ];

  return { updated, skipped, failed, skipReasons, errors: allErrors, failedStoreIds };
}

/** Pushes product metadata and optional variant price/SKU edits to all enabled linked stores. */
export async function pushProductEditsToStores(
  input: PushProductEditsInput,
): Promise<PushProductEditsResult> {
  const startedAt = new Date().toISOString();
  const admin = createApiSupabaseAdminClient();
  const { data: links } = await untyped(admin)
    .from("product_external_links")
    .select("store_id, variant_id, external_product_id, external_variant_id, sync_enabled")
    .eq("workspace_id", input.workspaceId)
    .eq("product_id", input.productId)
    .eq("sync_enabled", true);

  const targetMap = new Map<
    string,
    {
      storeId: string;
      externalProductId: string;
      variantLinks: Array<{ variantId: string; externalVariantId: string }>;
    }
  >();
  const excluded = new Set(input.excludeStoreIds ?? []);
  for (const row of (links ?? []) as Array<{
    store_id: string;
    variant_id: string;
    external_product_id: string;
    external_variant_id: string;
    sync_enabled: boolean;
  }>) {
    if (excluded.has(row.store_id)) continue;
    const key = `${row.store_id}:${row.external_product_id}`;
    const existing = targetMap.get(key);
    if (existing) {
      existing.variantLinks.push({
        variantId: row.variant_id,
        externalVariantId: row.external_variant_id,
      });
    } else {
      targetMap.set(key, {
        storeId: row.store_id,
        externalProductId: row.external_product_id,
        variantLinks: [
          { variantId: row.variant_id, externalVariantId: row.external_variant_id },
        ],
      });
    }
  }
  const targets = [...targetMap.values()];
  if (targets.length === 0) return { updated: 0, failed: 0, errors: [] };

  const { data: storesData } = await untyped(admin)
    .from("connected_stores")
    .select("id, name, store_url, provider, credentials_secret_id, seller_id")
    .in("id", [...new Set(targets.map((t) => t.storeId))]);

  const stores = new Map<string, StoreRow>();
  for (const store of (storesData ?? []) as StoreRow[]) {
    stores.set(store.id, store);
  }

  const stats = new Map<string, StoreSyncStat>();
  const errors: string[] = [];
  let updated = 0;
  let failed = 0;
  const nowIso = new Date().toISOString();

  for (const target of targets) {
    const store = stores.get(target.storeId);
    const stat = ensureStat(stats, target.storeId);
    stat.total += 1;
    if (!store) {
      failed += 1;
      stat.failed += 1;
      stat.skipped += 1;
      const msg = "Connected store not found.";
      stat.errors.push(msg);
      errors.push(msg);
      continue;
    }

    const mappedVariants = (input.patch.variants ?? [])
      .map((patchVariant) => {
        const externalVariantId =
          patchVariant.externalVariantId ??
          target.variantLinks.find((l) => l.variantId === patchVariant.variantId)
            ?.externalVariantId;
        if (!externalVariantId) return null;
        return {
          externalVariantId,
          ...(patchVariant.priceAmountMinor !== undefined
            ? { priceAmountMinor: patchVariant.priceAmountMinor }
            : {}),
          ...(patchVariant.sku !== undefined ? { sku: patchVariant.sku } : {}),
        };
      })
      .filter((v): v is NonNullable<typeof v> => v !== null);

    try {
      const payload = await readStoreCredentialsSecret(store.credentials_secret_id);
      const connector = createStoreConnector(
        store.store_url,
        payload,
        fetch,
        buildShopifyConnectorOptions(store.id, input.workspaceId),
      );
      await connector.updateProduct({
        externalProductId: target.externalProductId,
        ...(input.patch.title !== undefined ? { title: input.patch.title } : {}),
        ...(input.patch.description !== undefined ? { description: input.patch.description } : {}),
        ...(input.patch.status !== undefined ? { status: input.patch.status } : {}),
        ...(input.patch.tags !== undefined ? { tags: input.patch.tags } : {}),
        ...(input.patch.categories !== undefined ? { categories: input.patch.categories } : {}),
        ...(input.patch.imageUrls !== undefined ? { imageUrls: input.patch.imageUrls } : {}),
        ...(mappedVariants.length > 0 ? { variants: mappedVariants } : {}),
      });
      await untyped(admin)
        .from("product_external_links")
        .update({ last_synced_at: nowIso, updated_at: nowIso })
        .eq("store_id", store.id)
        .eq("product_id", input.productId);
      updated += 1;
      stat.updated += 1;
    } catch (error) {
      failed += 1;
      stat.failed += 1;
      stat.skipped += 1;
      const msg = error instanceof Error ? error.message : "Could not update product.";
      stat.errors.push(msg);
      errors.push(`${store.name}: ${msg}`);
    }
  }

  await writeOutboundSyncLogs(input.workspaceId, stores, stats, startedAt);

  return { updated, failed, errors };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * In-process fallback when Redis/BullMQ is not configured: retries with the
 * same exponential backoff shape as the queue so the outcome is equivalent.
 */
function runInlineWithRetries<T extends { failed: number; errors: string[]; failedStoreIds?: string[] }>(
  run: (retryStoreIds?: string[]) => Promise<T>,
): void {
  void (async () => {
    const delays = [300, 900, 2_700];
    let retryStoreIds: string[] | undefined;
    for (let attempt = 0; attempt < delays.length; attempt += 1) {
      try {
        const result = await run(retryStoreIds);
        if (result.failed === 0) return;
        if (attempt === delays.length - 1) {
          console.warn("[outbound-sync] Inline retries exhausted:", result.errors.slice(0, 5));
          return;
        }
        retryStoreIds =
          result.failedStoreIds && result.failedStoreIds.length > 0
            ? result.failedStoreIds
            : undefined;
      } catch (error) {
        if (attempt === delays.length - 1) {
          console.error("[outbound-sync] Inline sync failed after retries:", error);
          return;
        }
      }
      await sleep(delays[attempt]!);
    }
  })();
}

export async function enqueueStockPush(
  input: PushStockInput & { triggeredBy?: "manual" | "order" | "adjustment" | "webhook" },
): Promise<{ queued: boolean; jobId: string | null }> {
  const queued = await enqueuePushStockJob({
    workspaceId: input.workspaceId,
    variantIds: input.variantIds,
    ...(input.storeIds ? { storeIds: input.storeIds } : {}),
    ...(input.excludeStoreIds ? { excludeStoreIds: input.excludeStoreIds } : {}),
    triggeredBy: input.triggeredBy ?? "manual",
  });
  if (queued.queued) return queued;

  runInlineWithRetries((retryStoreIds) =>
    pushStockToStores({
      ...input,
      ...(retryStoreIds && retryStoreIds.length > 0 ? { storeIds: retryStoreIds } : {}),
    }),
  );
  return queued;
}

export async function enqueueProductEditPush(
  input: PushProductEditsInput,
  triggeredBy: "manual" | "webhook" = "manual",
): Promise<{ queued: boolean; jobId: string | null }> {
  const queued = await enqueueProductEditJob({
    workspaceId: input.workspaceId,
    productId: input.productId,
    patch: input.patch,
    ...(input.excludeStoreIds ? { excludeStoreIds: input.excludeStoreIds } : {}),
    triggeredBy,
  });
  if (queued.queued) return queued;

  runInlineWithRetries(() => pushProductEditsToStores(input));
  return queued;
}

/** Unique id helper for push jobs (retries are tracked per job). */
export function buildOutboundJobId(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}
