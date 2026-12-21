import type {
  AdjustStockInput,
  StockAdjustmentResult,
  StockMovement,
} from "@pakcommerce/shared/inventory";
import type { ApiDataResponse, ApiListResponse } from "@pakcommerce/shared/api";

import { apiFetch } from "./api-client";

export interface StockMovementListParams {
  workspaceId: string;
  variantId?: string;
  reasons?: string[];
  limit?: number;
  cursor?: string;
}

export interface StockMovementListResult {
  items: StockMovement[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
  };
  nextCursor?: string | null;
}

export async function fetchStockMovements(params: StockMovementListParams): Promise<StockMovementListResult> {
  const searchParams = new URLSearchParams({ workspaceId: params.workspaceId });
  if (params.variantId) searchParams.set("variantId", params.variantId);
  if (params.reasons?.length) searchParams.set("reasons", params.reasons.join(","));
  if (params.limit) searchParams.set("limit", String(params.limit));
  if (params.cursor) searchParams.set("cursor", params.cursor);

  const response = await apiFetch<ApiListResponse<StockMovement> & { nextCursor?: string | null }>(
    `/api/v1/inventory/movements?${searchParams.toString()}`,
  );

  return {
    items: response.data,
    meta: response.meta,
    nextCursor: response.nextCursor,
  };
}

export async function adjustStockApi(input: AdjustStockInput): Promise<StockAdjustmentResult> {
  const response = await apiFetch<ApiDataResponse<StockAdjustmentResult>>(
    "/api/v1/inventory/adjustments",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return response.data;
}
