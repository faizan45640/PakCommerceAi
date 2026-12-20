import type { ApiDataResponse, ApiListResponse, ApiMeta } from "@pakcommerce/shared/api";
import type { ApprovalDecisionResult, ApprovalRequest, ApprovalStatus } from "@pakcommerce/shared/approvals";

import { apiFetch } from "./api-client";

/** Client for the approval API (T-093). The page that uses it is T-094. */

export interface ApprovalListParams {
  workspaceId: string;
  /** Only these statuses, e.g. `["pending"]` for the queue. All when empty or absent. */
  statuses?: ApprovalStatus[];
  limit?: number;
  cursor?: string;
}

export interface ApprovalListResult {
  /** Newest first. */
  items: ApprovalRequest[];
  meta: ApiMeta;
  nextCursor: string | null;
}

export function buildApprovalListSearchParams(params: ApprovalListParams): URLSearchParams {
  const search = new URLSearchParams({ workspaceId: params.workspaceId });
  if (params.statuses && params.statuses.length > 0) search.set("statuses", params.statuses.join(","));
  if (params.limit !== undefined) search.set("limit", String(params.limit));
  if (params.cursor) search.set("cursor", params.cursor);
  return search;
}

export async function fetchApprovalRequests(params: ApprovalListParams): Promise<ApprovalListResult> {
  const response = await apiFetch<ApiListResponse<ApprovalRequest> & { nextCursor?: string | null }>(
    `/api/v1/approvals?${buildApprovalListSearchParams(params).toString()}`,
  );
  return { items: response.data, meta: response.meta, nextCursor: response.nextCursor ?? null };
}

/**
 * Approve or reject a waiting request. Approving also tries to run it: the
 * result's `execution` says whether it ran, failed, or isn't automatic yet.
 */
export async function decideApprovalRequest(input: {
  workspaceId: string;
  requestId: string;
  decision: "approve" | "reject";
  note?: string;
}): Promise<ApprovalDecisionResult> {
  const note = input.note?.trim();
  const response = await apiFetch<ApiDataResponse<ApprovalDecisionResult>>(
    `/api/v1/approvals/${encodeURIComponent(input.requestId)}/decision`,
    {
      method: "POST",
      body: JSON.stringify({ workspaceId: input.workspaceId, decision: input.decision, ...(note ? { note } : {}) }),
    },
  );
  return response.data;
}
