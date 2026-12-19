import type {
  ApiDataResponse,
  ConnectStoreInput,
  StoreImportSummary,
  StoreSummary,
  SyncLog,
} from "@pakcommerce/shared";

import { apiFetch } from "./api-client";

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
