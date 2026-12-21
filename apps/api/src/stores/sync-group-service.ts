import type {
  CreateSyncGroupInput,
  SyncGroup,
  SyncGroupPushResult,
} from "@pakcommerce/shared";
import { NotFoundError } from "../lib/http-errors.js";
import type { SellerContext } from "../middleware/seller-context.js";
import { pushStockToStores } from "./outbound-sync.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function untyped(client: unknown): any {
  return client;
}

interface SyncGroupRow {
  id: string;
  workspace_id: string;
  name: string;
  is_active: boolean;
  push_on_order_confirm: boolean;
  last_synced_at: string | null;
  last_sync_summary: string | null;
  created_at: string;
  updated_at: string;
}

function mapGroup(row: SyncGroupRow, storeIds: string[], variantIds: string[]): SyncGroup {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    isActive: row.is_active,
    pushOnOrderConfirm: row.push_on_order_confirm,
    storeIds,
    variantIds,
    lastSyncedAt: row.last_synced_at,
    lastSyncSummary: row.last_sync_summary,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listSyncGroups(
  auth: SellerContext,
  workspaceId: string,
): Promise<SyncGroup[]> {
  const { data: groups, error } = await untyped(auth.db)
    .from("sync_groups")
    .select("*")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message, { cause: error });

  const groupRows = (groups ?? []) as SyncGroupRow[];
  if (groupRows.length === 0) return [];

  const groupIds = groupRows.map((g) => g.id);
  const [{ data: storeLinks }, { data: itemLinks }] = await Promise.all([
    untyped(auth.db)
      .from("sync_group_stores")
      .select("sync_group_id, store_id")
      .in("sync_group_id", groupIds),
    untyped(auth.db)
      .from("sync_group_items")
      .select("sync_group_id, variant_id")
      .in("sync_group_id", groupIds),
  ]);

  const storesByGroup = new Map<string, string[]>();
  for (const row of (storeLinks ?? []) as Array<{ sync_group_id: string; store_id: string }>) {
    const list = storesByGroup.get(row.sync_group_id) ?? [];
    list.push(row.store_id);
    storesByGroup.set(row.sync_group_id, list);
  }

  const itemsByGroup = new Map<string, string[]>();
  for (const row of (itemLinks ?? []) as Array<{ sync_group_id: string; variant_id: string }>) {
    const list = itemsByGroup.get(row.sync_group_id) ?? [];
    list.push(row.variant_id);
    itemsByGroup.set(row.sync_group_id, list);
  }

  return groupRows.map((row) =>
    mapGroup(row, storesByGroup.get(row.id) ?? [], itemsByGroup.get(row.id) ?? []),
  );
}

export async function createSyncGroup(
  auth: SellerContext,
  input: CreateSyncGroupInput,
): Promise<SyncGroup> {
  const { data: workspace, error: wsErr } = await auth.db
    .from("workspaces")
    .select("id")
    .eq("id", input.workspaceId)
    .maybeSingle();
  if (wsErr) throw new Error(wsErr.message, { cause: wsErr });
  if (!workspace) throw new NotFoundError("Workspace not found.");

  const uniqueStoreIds = [...new Set(input.storeIds)];
  const uniqueVariantIds = [...new Set(input.variantIds)];

  const { data: variants, error: varErr } = await auth.db
    .from("product_variants")
    .select("id, product_id")
    .eq("workspace_id", input.workspaceId)
    .in("id", uniqueVariantIds);
  if (varErr) throw new Error(varErr.message, { cause: varErr });

  const variantRows = (variants ?? []) as Array<{ id: string; product_id: string }>;
  if (variantRows.length === 0) throw new NotFoundError("Selected product options not found.");

  const { data: created, error: createErr } = await untyped(auth.db)
    .from("sync_groups")
    .insert({
      workspace_id: input.workspaceId,
      seller_id: auth.sellerId,
      name: input.name,
      push_on_order_confirm: input.pushOnOrderConfirm,
    })
    .select("*")
    .single();
  if (createErr) throw new Error(createErr.message, { cause: createErr });

  const group = created as SyncGroupRow;

  await Promise.all([
    untyped(auth.db).from("sync_group_stores").insert(
      uniqueStoreIds.map((storeId) => ({
        sync_group_id: group.id,
        store_id: storeId,
        workspace_id: input.workspaceId,
        seller_id: auth.sellerId,
      })),
    ),
    untyped(auth.db).from("sync_group_items").insert(
      variantRows.map((v) => ({
        sync_group_id: group.id,
        variant_id: v.id,
        product_id: v.product_id,
        workspace_id: input.workspaceId,
        seller_id: auth.sellerId,
      })),
    ),
  ]);

  return mapGroup(
    group,
    uniqueStoreIds,
    variantRows.map((v) => v.id),
  );
}

export async function deleteSyncGroup(
  auth: SellerContext,
  workspaceId: string,
  groupId: string,
): Promise<void> {
  const { error } = await untyped(auth.db)
    .from("sync_groups")
    .delete()
    .eq("id", groupId)
    .eq("workspace_id", workspaceId);
  if (error) throw new Error(error.message, { cause: error });
}

async function pushVariantsToStores(
  workspaceId: string,
  variantIds: string[],
  storeIds?: string[],
): Promise<{ updated: number; skipped: number; failed: number; errors: string[] }> {
  return pushStockToStores({
    workspaceId,
    variantIds,
    ...(storeIds && storeIds.length > 0 ? { storeIds } : {}),
  });
}

export async function pushSyncGroupInventory(
  auth: SellerContext,
  workspaceId: string,
  groupId: string,
): Promise<SyncGroupPushResult> {
  const groups = await listSyncGroups(auth, workspaceId);
  const group = groups.find((g) => g.id === groupId);
  if (!group) throw new NotFoundError("Sync group not found.");

  const result = await pushVariantsToStores(workspaceId, group.variantIds, group.storeIds);
  const summary =
    result.failed > 0
      ? `Sent ${result.updated} · ${result.failed} couldn't be sent`
      : result.updated > 0
        ? `Sent stock for ${result.updated} item${result.updated === 1 ? "" : "s"}`
        : "Nothing to send: not listed on these stores yet";

  const nowIso = new Date().toISOString();
  await untyped(auth.db)
    .from("sync_groups")
    .update({ last_synced_at: nowIso, last_sync_summary: summary, updated_at: nowIso })
    .eq("id", group.id)
    .eq("workspace_id", workspaceId);

  return {
    groupId: group.id,
    updated: result.updated,
    skipped: result.skipped,
    failed: result.failed,
    summary,
    errors: result.errors.slice(0, 5),
  };
}

export interface ProductStoreLinkInfo {
  storeId: string;
  storeName: string;
  provider: "shopify" | "woocommerce" | "mock";
}

/** Returns a single-query map of `{ [productId]: ProductStoreLinkInfo[] }` for the Products table. */
export async function listProductStoreLinks(
  auth: SellerContext,
  workspaceId: string,
): Promise<Record<string, ProductStoreLinkInfo[]>> {
  const [{ data: stores, error: storesErr }, { data: links, error: linksErr }] = await Promise.all([
    untyped(auth.db)
      .from("connected_stores")
      .select("id, name, provider")
      .eq("workspace_id", workspaceId),
    untyped(auth.db)
      .from("product_external_links")
      .select("product_id, store_id")
      .eq("workspace_id", workspaceId),
  ]);
  if (storesErr) throw new Error(storesErr.message, { cause: storesErr });
  if (linksErr) throw new Error(linksErr.message, { cause: linksErr });

  const storeById = new Map<string, ProductStoreLinkInfo>();
  for (const store of (stores ?? []) as Array<{
    id: string;
    name: string;
    provider: "shopify" | "woocommerce" | "mock";
  }>) {
    storeById.set(store.id, {
      storeId: store.id,
      storeName: store.name,
      provider: store.provider,
    });
  }

  const byProduct: Record<string, ProductStoreLinkInfo[]> = {};
  const seen = new Set<string>();
  for (const row of (links ?? []) as Array<{ product_id: string; store_id: string }>) {
    const info = storeById.get(row.store_id);
    if (!info) continue;
    const key = `${row.product_id}:${row.store_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const list = byProduct[row.product_id] ?? [];
    list.push(info);
    byProduct[row.product_id] = list;
  }

  return byProduct;
}

/** 1-click stock push for a single product to all (or selected) linked stores. */
export async function pushSingleProductInventory(
  auth: SellerContext,
  workspaceId: string,
  productId: string,
  storeIds?: string[],
): Promise<{ updated: number; skipped: number; failed: number; summary: string; errors: string[] }> {
  const { data: variants, error } = await auth.db
    .from("product_variants")
    .select("id")
    .eq("workspace_id", workspaceId)
    .eq("product_id", productId);
  if (error) throw new Error(error.message, { cause: error });

  const variantIds = ((variants ?? []) as Array<{ id: string }>).map((v) => v.id);
  if (variantIds.length === 0) {
    return { updated: 0, skipped: 0, failed: 0, summary: "This product has no sizes or options to send.", errors: [] };
  }

  const result = await pushVariantsToStores(workspaceId, variantIds, storeIds);
  const summary =
    result.failed > 0
      ? `Sent ${result.updated} · ${result.failed} couldn't be sent`
      : result.updated > 0
        ? `Sent stock for ${result.updated} item${result.updated === 1 ? "" : "s"}`
        : "Not listed on a connected store yet";

  return {
    updated: result.updated,
    skipped: result.skipped,
    failed: result.failed,
    summary,
    errors: result.errors.slice(0, 5),
  };
}
