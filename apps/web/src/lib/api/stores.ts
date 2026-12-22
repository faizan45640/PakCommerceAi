import type {
  ApiDataResponse,
  ConnectStoreInput,
  CreateSyncGroupInput,
  ShopifyInstallResponse,
  StockConflict,
  StoreImportSummary,
  StoreInboundOffer,
  StoreSummary,
  SyncGroup,
  SyncGroupPushResult,
  SyncLog,
  WooCommerceInstallResponse,
} from "@pakcommerce/shared";

import { apiFetch } from "./api-client";

export async function startShopifyOAuth(workspaceId: string, shop: string): Promise<ShopifyInstallResponse> {
  const params = new URLSearchParams({ workspaceId, shop, mode: "json" }).toString();
  const response = await apiFetch<ApiDataResponse<ShopifyInstallResponse>>(
    `/api/v1/stores/shopify/install?${params}`,
  );
  return response.data;
}

export async function startWooCommerceOAuth(
  workspaceId: string,
  storeUrl: string,
): Promise<WooCommerceInstallResponse> {
  const params = new URLSearchParams({ workspaceId, storeUrl, mode: "json" }).toString();
  const response = await apiFetch<ApiDataResponse<WooCommerceInstallResponse>>(
    `/api/v1/stores/woocommerce/install?${params}`,
  );
  return response.data;
}

export async function fetchStores(workspaceId: string): Promise<StoreSummary[]> {
  const query = new URLSearchParams({ workspaceId }).toString();
  const response = await apiFetch<ApiDataResponse<StoreSummary[]>>(`/api/v1/stores?${query}`);
  return response.data;
}

export async function connectStore(input: ConnectStoreInput): Promise<StoreSummary> {
  const response = await apiFetch<ApiDataResponse<StoreSummary>>("/api/v1/stores", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return response.data;
}

export async function testStoreConnection(workspaceId: string, storeId: string): Promise<StoreSummary> {
  const query = new URLSearchParams({ workspaceId }).toString();
  const response = await apiFetch<ApiDataResponse<StoreSummary>>(
    `/api/v1/stores/${encodeURIComponent(storeId)}/test?${query}`,
    { method: "POST" },
  );
  return response.data;
}

export async function syncStoreProducts(workspaceId: string, storeId: string): Promise<StoreImportSummary> {
  const query = new URLSearchParams({ workspaceId }).toString();
  const response = await apiFetch<ApiDataResponse<StoreImportSummary>>(
    `/api/v1/stores/${encodeURIComponent(storeId)}/sync?${query}`,
    { method: "POST" },
  );
  return response.data;
}

export async function fetchSyncLogs(workspaceId: string, storeId?: string): Promise<SyncLog[]> {
  const params = new URLSearchParams({ workspaceId });
  if (storeId) params.set("storeId", storeId);
  const response = await apiFetch<ApiDataResponse<SyncLog[]>>(`/api/v1/stores/sync-logs?${params.toString()}`);
  return response.data;
}

export async function fetchInboundOffers(workspaceId: string): Promise<StoreInboundOffer[]> {
  const params = new URLSearchParams({ workspaceId });
  const response = await apiFetch<ApiDataResponse<StoreInboundOffer[]>>(
    `/api/v1/stores/inbound-offers?${params.toString()}`,
  );
  return response.data;
}

export async function acceptInboundOffer(
  workspaceId: string,
  offerId: string,
): Promise<{ offer: StoreInboundOffer; outcome: "created" | "updated" | "skipped" }> {
  const params = new URLSearchParams({ workspaceId });
  const response = await apiFetch<
    ApiDataResponse<{ offer: StoreInboundOffer; outcome: "created" | "updated" | "skipped" }>
  >(`/api/v1/stores/inbound-offers/${encodeURIComponent(offerId)}/accept?${params.toString()}`, {
    method: "POST",
  });
  return response.data;
}

export async function dismissInboundOffer(
  workspaceId: string,
  offerId: string,
): Promise<StoreInboundOffer> {
  const params = new URLSearchParams({ workspaceId });
  const response = await apiFetch<ApiDataResponse<StoreInboundOffer>>(
    `/api/v1/stores/inbound-offers/${encodeURIComponent(offerId)}/dismiss?${params.toString()}`,
    { method: "POST" },
  );
  return response.data;
}

export async function disconnectStore(workspaceId: string, storeId: string): Promise<void> {
  const query = new URLSearchParams({ workspaceId }).toString();
  await apiFetch(`/api/v1/stores/${encodeURIComponent(storeId)}?${query}`, { method: "DELETE" });
}

export async function repairStoreWebhooksApi(
  workspaceId: string,
  storeId: string,
): Promise<{ registered: string[]; failed: Array<{ topic: string; reason: string }> }> {
  const query = new URLSearchParams({ workspaceId }).toString();
  const response = await apiFetch<
    ApiDataResponse<{ registered: string[]; failed: Array<{ topic: string; reason: string }> }>
  >(`/api/v1/stores/${encodeURIComponent(storeId)}/repair-webhooks?${query}`, {
    method: "POST",
  });
  return response.data;
}

export async function fetchSyncGroups(workspaceId: string): Promise<SyncGroup[]> {
  const query = new URLSearchParams({ workspaceId }).toString();
  const response = await apiFetch<ApiDataResponse<SyncGroup[]>>(`/api/v1/stores/sync-groups?${query}`);
  return response.data;
}

export async function createSyncGroup(input: CreateSyncGroupInput): Promise<SyncGroup> {
  const response = await apiFetch<ApiDataResponse<SyncGroup>>("/api/v1/stores/sync-groups", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return response.data;
}

export async function pushSyncGroup(workspaceId: string, groupId: string): Promise<SyncGroupPushResult> {
  const query = new URLSearchParams({ workspaceId }).toString();
  const response = await apiFetch<ApiDataResponse<SyncGroupPushResult>>(
    `/api/v1/stores/sync-groups/${encodeURIComponent(groupId)}/push?${query}`,
    { method: "POST" },
  );
  return response.data;
}

export async function deleteSyncGroup(workspaceId: string, groupId: string): Promise<void> {
  const query = new URLSearchParams({ workspaceId }).toString();
  await apiFetch(`/api/v1/stores/sync-groups/${encodeURIComponent(groupId)}?${query}`, { method: "DELETE" });
}

export interface ProductStoreLinkInfo {
  storeId: string;
  storeName: string;
  provider: "shopify" | "woocommerce" | "mock";
  syncEnabled: boolean;
  hasConflict: boolean;
  lastSyncedAt: string | null;
}

export interface ProductSyncSkipReasons {
  notListed: number;
  paused: number;
  conflict: number;
  untracked: number;
}

export interface ProductSyncResult {
  updated: number;
  skipped: number;
  failed: number;
  skipReasons?: ProductSyncSkipReasons;
  summary: string;
  errors: string[];
}

export async function fetchProductStoreLinks(
  workspaceId: string,
): Promise<Record<string, ProductStoreLinkInfo[]>> {
  const query = new URLSearchParams({ workspaceId }).toString();
  const response = await apiFetch<ApiDataResponse<Record<string, ProductStoreLinkInfo[]>>>(
    `/api/v1/stores/product-links?${query}`,
  );
  return response.data;
}

export async function syncSingleProduct(
  workspaceId: string,
  productId: string,
  storeIds?: string[],
): Promise<ProductSyncResult> {
  const query = new URLSearchParams({ workspaceId }).toString();
  const response = await apiFetch<ApiDataResponse<ProductSyncResult>>(
    `/api/v1/stores/products/${encodeURIComponent(productId)}/sync?${query}`,
    {
      method: "POST",
      body: JSON.stringify(storeIds && storeIds.length > 0 ? { storeIds } : {}),
    },
  );
  return response.data;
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

export async function fetchProductChannels(
  workspaceId: string,
  productId: string,
): Promise<ProductChannelStatus[]> {
  const query = new URLSearchParams({ workspaceId }).toString();
  const response = await apiFetch<ApiDataResponse<ProductChannelStatus[]>>(
    `/api/v1/stores/products/${encodeURIComponent(productId)}/channels?${query}`,
  );
  return response.data;
}

export async function toggleProductChannelSync(
  workspaceId: string,
  productId: string,
  storeId: string,
  syncEnabled: boolean,
): Promise<void> {
  const query = new URLSearchParams({ workspaceId }).toString();
  await apiFetch(
    `/api/v1/stores/products/${encodeURIComponent(productId)}/channels/${encodeURIComponent(storeId)}?${query}`,
    { method: "PATCH", body: JSON.stringify({ syncEnabled }) },
  );
}

export async function publishProductToStoreApi(
  workspaceId: string,
  productId: string,
  storeId: string,
): Promise<{ externalProductId: string; storeName: string }> {
  const query = new URLSearchParams({ workspaceId }).toString();
  const response = await apiFetch<ApiDataResponse<{ externalProductId: string; storeName: string }>>(
    `/api/v1/stores/products/${encodeURIComponent(productId)}/publish?${query}`,
    { method: "POST", body: JSON.stringify({ storeId }) },
  );
  return response.data;
}

/** Every open stock conflict in the workspace, or only one product's. */
export async function fetchStockConflicts(workspaceId: string, productId?: string): Promise<StockConflict[]> {
  const params = new URLSearchParams({ workspaceId });
  if (productId) params.set("productId", productId);
  const response = await apiFetch<ApiDataResponse<StockConflict[]>>(`/api/v1/stores/conflicts?${params.toString()}`);
  return response.data;
}

export async function resolveStockConflictApi(
  workspaceId: string,
  linkId: string,
  resolution: "keep_central" | "keep_store",
): Promise<{ message: string }> {
  const query = new URLSearchParams({ workspaceId }).toString();
  const response = await apiFetch<ApiDataResponse<{ message: string }>>(
    `/api/v1/stores/conflicts/${encodeURIComponent(linkId)}/resolve?${query}`,
    { method: "POST", body: JSON.stringify({ resolution }) },
  );
  return response.data;
}

export interface CategorySyncRule {
  id: string;
  workspace_id: string;
  category_id: string;
  store_id: string;
  auto_publish: boolean;
  is_active: boolean;
  created_at: string;
}

export async function fetchCategorySyncRules(workspaceId: string): Promise<CategorySyncRule[]> {
  const query = new URLSearchParams({ workspaceId }).toString();
  const response = await apiFetch<ApiDataResponse<CategorySyncRule[]>>(
    `/api/v1/stores/category-rules?${query}`,
  );
  return response.data;
}

export async function saveCategorySyncRule(input: {
  workspaceId: string;
  categoryId: string;
  storeId: string;
  autoPublish?: boolean;
}): Promise<CategorySyncRule> {
  const response = await apiFetch<ApiDataResponse<CategorySyncRule>>(
    "/api/v1/stores/category-rules",
    { method: "POST", body: JSON.stringify(input) },
  );
  return response.data;
}

export async function deleteCategorySyncRule(workspaceId: string, ruleId: string): Promise<void> {
  const query = new URLSearchParams({ workspaceId }).toString();
  await apiFetch(`/api/v1/stores/category-rules/${encodeURIComponent(ruleId)}?${query}`, {
    method: "DELETE",
  });
}

export async function applyCategorySyncRuleApi(
  workspaceId: string,
  ruleId: string,
): Promise<{
  totalMatched: number;
  published: number;
  alreadyListed: number;
  failed: number;
  errors: string[];
}> {
  const query = new URLSearchParams({ workspaceId }).toString();
  const response = await apiFetch<
    ApiDataResponse<{
      totalMatched: number;
      published: number;
      alreadyListed: number;
      failed: number;
      errors: string[];
    }>
  >(`/api/v1/stores/category-rules/${encodeURIComponent(ruleId)}/apply?${query}`, {
    method: "POST",
  });
  return response.data;
}

export interface PartnerShare {
  id: string;
  owner_workspace_id: string;
  partner_email: string;
  permission: "view_only" | "auto_sync";
  category_id: string | null;
  product_id: string | null;
  revoked_at: string | null;
  created_at: string;
}

export async function fetchPartnerShares(workspaceId: string): Promise<PartnerShare[]> {
  const query = new URLSearchParams({ workspaceId }).toString();
  const response = await apiFetch<ApiDataResponse<PartnerShare[]>>(
    `/api/v1/stores/partner-shares?${query}`,
  );
  return response.data;
}

export async function createPartnerShareApi(input: {
  workspaceId: string;
  partnerEmail: string;
  permission: "view_only" | "auto_sync";
  categoryId?: string | null;
  productId?: string | null;
}): Promise<PartnerShare> {
  const response = await apiFetch<ApiDataResponse<PartnerShare>>(
    "/api/v1/stores/partner-shares",
    { method: "POST", body: JSON.stringify(input) },
  );
  return response.data;
}

export async function revokePartnerShareApi(workspaceId: string, shareId: string): Promise<void> {
  const query = new URLSearchParams({ workspaceId }).toString();
  await apiFetch(
    `/api/v1/stores/partner-shares/${encodeURIComponent(shareId)}/revoke?${query}`,
    { method: "POST" },
  );
}

export interface PartnerCatalogProduct {
  id: string;
  title: string;
  description: string | null;
  status: "active" | "draft" | "archived";
  tags: string[];
  imageUrl: string | null;
  linkedPartnerProductId: string | null;
  variants: Array<{
    id: string;
    title: string;
    sku: string | null;
    priceAmountMinor: number;
    compareAtPriceAmountMinor: number | null;
    quantityOnHand: number | null;
    trackInventory: boolean;
  }>;
}

export interface PartnerCatalogShare {
  shareId: string;
  ownerWorkspaceId: string;
  permission: "view_only" | "auto_sync";
  productId: string | null;
  categoryId: string | null;
  products: PartnerCatalogProduct[];
}

export async function fetchPartnerCatalog(workspaceId: string): Promise<PartnerCatalogShare[]> {
  const query = new URLSearchParams({ workspaceId }).toString();
  const response = await apiFetch<ApiDataResponse<PartnerCatalogShare[]>>(
    `/api/v1/stores/partner-catalog?${query}`,
  );
  return response.data;
}

export async function importPartnerProductApi(input: {
  workspaceId: string;
  shareId: string;
  productId: string;
  storeId?: string;
}): Promise<{ partnerProductId: string; created: boolean; publishedStoreId: string | null }> {
  const response = await apiFetch<
    ApiDataResponse<{ partnerProductId: string; created: boolean; publishedStoreId: string | null }>
  >("/api/v1/stores/partner-catalog/import", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return response.data;
}

export interface PartnerAccessLogEntry {
  id: string;
  share_id: string;
  owner_workspace_id: string;
  partner_workspace_id: string;
  partner_seller_id: string;
  partner_email: string;
  action: "view_catalog" | "import_product" | "publish_product";
  product_id: string | null;
  created_at: string;
}

export async function fetchPartnerAccessLog(workspaceId: string): Promise<PartnerAccessLogEntry[]> {
  const query = new URLSearchParams({ workspaceId }).toString();
  const response = await apiFetch<ApiDataResponse<PartnerAccessLogEntry[]>>(
    `/api/v1/stores/partner-access-log?${query}`,
  );
  return response.data;
}
