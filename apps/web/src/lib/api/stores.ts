import type {
  ApiDataResponse,
  ConnectStoreInput,
  CreateSyncGroupInput,
  ShopifyInstallResponse,
  StoreImportSummary,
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

export async function disconnectStore(workspaceId: string, storeId: string): Promise<void> {
  const query = new URLSearchParams({ workspaceId }).toString();
  await apiFetch(`/api/v1/stores/${encodeURIComponent(storeId)}?${query}`, { method: "DELETE" });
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
}

export interface ProductSyncResult {
  updated: number;
  skipped: number;
  failed: number;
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
