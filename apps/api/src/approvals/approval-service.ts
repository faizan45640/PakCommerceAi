import type { AppSupabaseClient, Json } from "@pakcommerce/integrations/supabase";
import {
  approvalEntityOf,
  approvalRequirement,
  deriveCustomerTags,
  isApprovalExpired,
  type ApiMeta,
  type ApprovalContext,
  type ApprovalDecisionResult,
  type ApprovalRequest,
  type ApprovalStatus,
  type ParsedApprovalDecisionInput,
  type ParsedApprovalSearchQuery,
  type ParsedCreateApprovalRequestInput,
} from "@pakcommerce/shared";

import { ConflictError, NotFoundError, ValidationError } from "../lib/http-errors.js";
import { decodePageCursor, encodePageCursor } from "../lib/page-cursor.js";
import { createApiSupabaseAdminClient } from "../lib/supabase.js";
import type { SellerContext } from "../middleware/seller-context.js";
import { loadOrderSettings } from "../sales-agent/settings-service.js";
import {
  runApprovalExecutor,
  stubApprovalExecutors,
  type ApprovalExecutors,
} from "./approval-executors.js";
import {
  APPROVAL_REQUEST_COLUMNS,
  toApprovalRequest,
  type ApprovalRequestRow,
} from "./approval-mapper.js";

/**
 * The approval API (T-093): create, list, decide, expire and execute.
 *
 * Two database clients, on purpose, because the database (T-092) decides who
 * may do what by role:
 *   - `auth.db` (the seller's token): reads, creates, and approves or rejects.
 *     The database records the reviewer from this session, so a decision can
 *     only ever be the signed-in seller's.
 *   - the system client (service role): expires overdue requests and records
 *     whether an approved action ran. Only used after `auth.db` has shown the
 *     request or workspace belongs to this seller.
 */

export interface ApprovalServiceDeps {
  /** Service-role client for the system's moves. */
  system: () => AppSupabaseClient;
  executors: ApprovalExecutors;
  now: () => Date;
}

export const defaultApprovalServiceDeps: ApprovalServiceDeps = {
  system: createApiSupabaseAdminClient,
  executors: stubApprovalExecutors,
  now: () => new Date(),
};

/**
 * Overdue requests are expired a little after their deadline, never before:
 * the database refuses an early expiry, and its clock may trail this server's.
 */
export const EXPIRY_CLOCK_MARGIN_MS = 30_000;

const STATUS_WORDS: Record<ApprovalStatus, string> = {
  pending: "still waiting",
  approved: "already approved",
  rejected: "already rejected",
  expired: "expired",
  executed: "already approved and done",
  failed: "already approved, but couldn't be run",
};

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

/**
 * Queues an AI or automation action for the seller. The reasons come from the
 * T-091 rule (`approvalRequirement`), never from the caller, and an action the
 * rule says can run directly is refused rather than queued.
 */
export async function createApprovalRequest(
  auth: SellerContext,
  input: ParsedCreateApprovalRequestInput,
): Promise<ApprovalRequest> {
  const context = await loadApprovalContext(auth, input);
  const requirement = approvalRequirement(input.action, context);

  if (!requirement.required) {
    throw new ValidationError("This action doesn't need the seller's approval. Run it directly.", {
      action: ["No approval rule applies to this action."],
    });
  }

  const entity = approvalEntityOf(input.action);
  const { data, error } = await auth.db
    .from("approval_requests")
    .insert({
      workspace_id: input.workspaceId,
      seller_id: auth.sellerId,
      requested_by: input.requestedBy,
      action_kind: input.action.kind,
      action: input.action as unknown as Json,
      entity_type: entity.type,
      entity_id: entity.id,
      reasons: requirement.reasons,
    })
    .select(APPROVAL_REQUEST_COLUMNS)
    .single();

  if (error) throw translateWriteError(error);
  return toApprovalRequest(data as ApprovalRequestRow);
}

/** The facts `approvalRequirement` needs that only the database knows. */
async function loadApprovalContext(
  auth: SellerContext,
  input: ParsedCreateApprovalRequestInput,
): Promise<ApprovalContext> {
  const { action } = input;
  const context: ApprovalContext = { requestedBy: input.requestedBy };

  if (action.kind === "order.confirm_ai_draft") {
    context.autoConfirmOrders = (await loadOrderSettings(auth.db, input.workspaceId)).autoConfirmOrders;
  }
  if (action.kind === "courier.book_shipment" || action.kind === "courier.cancel_shipment") {
    context.customerTags = await customerTagsForOrder(auth, input.workspaceId, action.orderId);
  }

  return context;
}

async function customerTagsForOrder(auth: SellerContext, workspaceId: string, orderId: string) {
  const { data: order, error: orderError } = await auth.db
    .from("orders")
    .select("customer_id")
    .eq("id", orderId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (orderError) throw new Error(orderError.message, { cause: orderError });
  if (!order) throw new NotFoundError("Order not found.");

  const { data: summary, error: summaryError } = await auth.db
    .from("customer_summary")
    .select("completed_order_count, returned_order_count, risk_note_count")
    .eq("id", order.customer_id)
    .maybeSingle();
  if (summaryError) throw new Error(summaryError.message, { cause: summaryError });

  return deriveCustomerTags({
    completedOrderCount: summary?.completed_order_count ?? 0,
    riskNoteCount: summary?.risk_note_count ?? 0,
    statusCounts: { returned: summary?.returned_order_count ?? 0 },
  });
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

/** A workspace's requests, newest first. Overdue ones are expired first, so none shows as waiting past its deadline. */
export async function listApprovalRequests(
  auth: SellerContext,
  query: ParsedApprovalSearchQuery,
  deps: ApprovalServiceDeps = defaultApprovalServiceDeps,
): Promise<{ items: ApprovalRequest[]; meta: ApiMeta; nextCursor: string | null }> {
  await expireOverdueApprovalRequests(auth, query.workspaceId, deps);

  const page = decodePageCursor(query.cursor);
  const offset = (page - 1) * query.limit;

  let builder = auth.db
    .from("approval_requests")
    .select(APPROVAL_REQUEST_COLUMNS, { count: "exact" })
    .eq("workspace_id", query.workspaceId);
  if (query.statuses?.length) builder = builder.in("status", query.statuses);

  const { data, count, error } = await builder
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + query.limit - 1);

  if (error) throw new Error(error.message, { cause: error });

  const rows = (data ?? []) as ApprovalRequestRow[];
  const total = count ?? 0;
  return {
    items: rows.map(toApprovalRequest),
    meta: { page, pageSize: query.limit, total },
    nextCursor: offset + rows.length < total ? encodePageCursor(page + 1) : null,
  };
}

export async function getApprovalRequest(
  auth: SellerContext,
  workspaceId: string,
  requestId: string,
): Promise<ApprovalRequest> {
  const { data, error } = await auth.db
    .from("approval_requests")
    .select(APPROVAL_REQUEST_COLUMNS)
    .eq("id", requestId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();

  if (error) throw new Error(error.message, { cause: error });
  if (!data) throw new NotFoundError("Approval request not found.");
  return toApprovalRequest(data as ApprovalRequestRow);
}

// ---------------------------------------------------------------------------
// Decide
// ---------------------------------------------------------------------------

/**
 * The seller approves or rejects. An approval then runs the action through its
 * executor (stubs for now: see approval-executors.ts).
 */
export async function decideApprovalRequest(
  auth: SellerContext,
  requestId: string,
  input: ParsedApprovalDecisionInput,
  deps: ApprovalServiceDeps = defaultApprovalServiceDeps,
): Promise<ApprovalDecisionResult> {
  const current = await getApprovalRequest(auth, input.workspaceId, requestId);
  if (current.status !== "pending") {
    throw new ConflictError(`This request is ${STATUS_WORDS[current.status]}.`);
  }

  if (input.decision === "approve" && isApprovalExpired(current, deps.now())) {
    await expireOverdueApprovalRequests(auth, input.workspaceId, deps);
    throw new ConflictError("This request expired, so it can no longer be approved.");
  }

  const { data, error } = await auth.db
    .from("approval_requests")
    .update({
      status: input.decision === "approve" ? "approved" : "rejected",
      reviewer_note: input.note?.trim() ? input.note.trim() : null,
    })
    .eq("id", requestId)
    .eq("workspace_id", input.workspaceId)
    // Someone deciding at the same moment: only one of the two updates matches.
    .eq("status", "pending")
    .select(APPROVAL_REQUEST_COLUMNS)
    .maybeSingle();

  if (error) throw translateWriteError(error);
  if (!data) {
    const latest = await getApprovalRequest(auth, input.workspaceId, requestId);
    throw new ConflictError(`This request is ${STATUS_WORDS[latest.status]}.`);
  }

  const decided = toApprovalRequest(data as ApprovalRequestRow);
  if (decided.status === "rejected") return { request: decided, execution: null };
  return runApproved(decided, deps);
}

// ---------------------------------------------------------------------------
// Execute
// ---------------------------------------------------------------------------

/**
 * Tries to run an approved request again, for example once its kind of action
 * has a real executor. Only an `approved` request can run.
 */
export async function executeApprovalRequest(
  auth: SellerContext,
  workspaceId: string,
  requestId: string,
  deps: ApprovalServiceDeps = defaultApprovalServiceDeps,
): Promise<ApprovalDecisionResult> {
  const current = await getApprovalRequest(auth, workspaceId, requestId);
  if (current.status !== "approved") {
    throw new ConflictError(`Only an approved request can run. This one is ${STATUS_WORDS[current.status]}.`);
  }
  return runApproved(current, deps);
}

/**
 * Runs the executor and records the outcome as the system. `not_run` records
 * nothing: the request stays `approved`, because nothing changed.
 *
 * A real executor must be safe to call twice (or claim the request first):
 * two execute calls at the same moment both reach it before either records.
 */
async function runApproved(
  request: ApprovalRequest,
  deps: ApprovalServiceDeps,
): Promise<ApprovalDecisionResult> {
  const result = await runApprovalExecutor(deps.executors, request);
  if (result.outcome === "not_run") {
    return { request, execution: { outcome: "not_run", message: result.message } };
  }

  const { data, error } = await deps
    .system()
    .from("approval_requests")
    .update(
      result.outcome === "executed"
        ? { status: "executed" }
        : { status: "failed", failure_reason: result.message },
    )
    .eq("id", request.id)
    .eq("workspace_id", request.workspaceId)
    .eq("status", "approved")
    .select(APPROVAL_REQUEST_COLUMNS)
    .maybeSingle();

  if (error) throw new Error(error.message, { cause: error });
  if (!data) throw new ConflictError("This request changed while it was running. Reload to see where it stands.");

  return {
    request: toApprovalRequest(data as ApprovalRequestRow),
    execution:
      result.outcome === "executed"
        ? { outcome: "executed", message: null }
        : { outcome: "failed", message: result.message },
  };
}

// ---------------------------------------------------------------------------
// Expire
// ---------------------------------------------------------------------------

/**
 * Marks a workspace's overdue pending requests `expired`. Returns how many.
 * Runs as the system (only it may expire), after checking with the seller's
 * own session that the workspace is theirs.
 */
export async function expireOverdueApprovalRequests(
  auth: SellerContext,
  workspaceId: string,
  deps: ApprovalServiceDeps = defaultApprovalServiceDeps,
): Promise<number> {
  const { data: workspace, error: workspaceError } = await auth.db
    .from("workspaces")
    .select("id")
    .eq("id", workspaceId)
    .maybeSingle();
  if (workspaceError) throw new Error(workspaceError.message, { cause: workspaceError });
  if (!workspace) throw new NotFoundError("Workspace not found.");

  const cutoff = new Date(deps.now().getTime() - EXPIRY_CLOCK_MARGIN_MS).toISOString();
  const { data, error } = await deps
    .system()
    .from("approval_requests")
    .update({ status: "expired" })
    .eq("workspace_id", workspaceId)
    .eq("status", "pending")
    .lte("expires_at", cutoff)
    .select("id");

  if (error) throw new Error(error.message, { cause: error });
  return (data ?? []).length;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Database refusals (T-092 triggers, RLS) as API errors. */
export function translateWriteError(error: { message: string; code?: string }): Error {
  const message = error.message;

  if (/is not in workspace/i.test(message)) {
    return new NotFoundError("The order or product this action changes isn't in this workspace.");
  }
  if (/row-level security|approval_requests_workspace_seller_fkey/i.test(message)) {
    return new NotFoundError("Workspace not found.");
  }
  if (/can no longer be approved/i.test(message)) {
    return new ConflictError("This request expired, so it can no longer be approved.");
  }
  if (/illegal approval transition/i.test(message)) {
    return new ConflictError("That change isn't allowed for this request any more.");
  }
  if (/approval_requests_entity_matches_action|approval_requests_action_kind_matches/i.test(message)) {
    return new ValidationError("The action doesn't match the record it changes.", {
      action: ["The action's id doesn't match its record."],
    });
  }
  return new Error(message, { cause: error });
}
