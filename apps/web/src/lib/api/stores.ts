import type {
  ApiDataResponse,
  ConnectStoreInput,
  ShopifyInstallResponse,
  StoreImportSummary,
  StoreSummary,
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
