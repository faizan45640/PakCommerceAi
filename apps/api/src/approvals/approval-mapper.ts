import type { Database } from "@pakcommerce/integrations/supabase";
import type { ApprovalAction, ApprovalRequest } from "@pakcommerce/shared";

/**
 * Row <-> contract translation for approval requests (T-093).
 *
 * The table mirrors `approvalRequestSchema` column for column (T-092), so this
 * is snake_case to camelCase plus one cast: `action` is stored as JSON and was
 * validated with `approvalActionSchema` before it was inserted.
 * Pure functions, tested without a database.
 */

export type ApprovalRequestRow = Database["public"]["Tables"]["approval_requests"]["Row"];

export const APPROVAL_REQUEST_COLUMNS =
  "id, workspace_id, seller_id, requested_by, action_kind, action, entity_type, entity_id, reasons, status, reviewer_id, reviewer_note, failure_reason, created_at, expires_at, decided_at, executed_at";

export function toApprovalRequest(row: ApprovalRequestRow): ApprovalRequest {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    sellerId: row.seller_id,
    requestedBy: row.requested_by,
    action: row.action as unknown as ApprovalAction,
    entityType: row.entity_type,
    entityId: row.entity_id,
    reasons: row.reasons,
    status: row.status,
    reviewerId: row.reviewer_id,
    reviewerNote: row.reviewer_note,
    failureReason: row.failure_reason,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    decidedAt: row.decided_at,
    executedAt: row.executed_at,
  };
}
