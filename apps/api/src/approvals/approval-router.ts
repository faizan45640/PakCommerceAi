import {
  approvalDecisionInputSchema,
  approvalSearchQuerySchema,
  approvalWorkspaceInputSchema,
  createApprovalRequestInputSchema,
} from "@pakcommerce/shared";
import { Router } from "express";
import { z } from "zod";

import { parseOrThrow } from "../lib/parse-or-throw.js";
import { sellerContext } from "../middleware/seller-context.js";
import {
  createApprovalRequest,
  decideApprovalRequest,
  executeApprovalRequest,
  expireOverdueApprovalRequests,
  getApprovalRequest,
  listApprovalRequests,
} from "./approval-service.js";

/**
 * HTTP for human approval (T-093). Parse against the shared contract, call
 * the service, shape the response. Mounted behind `requireAuth`.
 *
 *   GET  /approvals                 list (queue: ?statuses=pending)
 *   POST /approvals                 create a request for an AI action
 *   POST /approvals/expire          expire this workspace's overdue requests
 *   GET  /approvals/:id             one request
 *   POST /approvals/:id/decision    approve or reject (the seller)
 *   POST /approvals/:id/execute     run an approved request again
 */
export const approvalRouter = Router();

const requestIdSchema = z.object({ id: z.uuid() });
const workspaceQuerySchema = z.object({ workspaceId: z.uuid() });

/** HTTP query strings are flat: `statuses=pending,approved`. */
function normaliseSearchQuery(query: Record<string, unknown>): Record<string, unknown> {
  const statuses =
    query.statuses === undefined
      ? undefined
      : (Array.isArray(query.statuses) ? query.statuses.map(String) : String(query.statuses).split(","))
          .map((value) => value.trim())
          .filter(Boolean);

  return {
    workspaceId: query.workspaceId,
    ...(statuses === undefined ? {} : { statuses }),
    ...(query.limit === undefined ? {} : { limit: Number(query.limit) }),
    cursor: query.cursor,
  };
}

approvalRouter.get("/", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const query = parseOrThrow(
      approvalSearchQuerySchema,
      normaliseSearchQuery(request.query as Record<string, unknown>),
      "approval query",
    );
    const { items, meta, nextCursor } = await listApprovalRequests(auth, query);
    response.json({ data: items, meta, nextCursor });
  } catch (error) {
    next(error);
  }
});

approvalRouter.post("/", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const input = parseOrThrow(createApprovalRequestInputSchema, request.body, "approval request");
    response.status(201).json({ data: await createApprovalRequest(auth, input) });
  } catch (error) {
    next(error);
  }
});

approvalRouter.post("/expire", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const { workspaceId } = parseOrThrow(approvalWorkspaceInputSchema, request.body, "expire request");
    response.json({ data: { expired: await expireOverdueApprovalRequests(auth, workspaceId) } });
  } catch (error) {
    next(error);
  }
});

approvalRouter.get("/:id", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const { id } = parseOrThrow(requestIdSchema, request.params, "approval request id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "approval query");
    response.json({ data: await getApprovalRequest(auth, workspaceId, id) });
  } catch (error) {
    next(error);
  }
});

approvalRouter.post("/:id/decision", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const { id } = parseOrThrow(requestIdSchema, request.params, "approval request id");
    const input = parseOrThrow(approvalDecisionInputSchema, request.body, "approval decision");
    response.json({ data: await decideApprovalRequest(auth, id, input) });
  } catch (error) {
    next(error);
  }
});

approvalRouter.post("/:id/execute", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const { id } = parseOrThrow(requestIdSchema, request.params, "approval request id");
    const { workspaceId } = parseOrThrow(approvalWorkspaceInputSchema, request.body, "execute request");
    response.json({ data: await executeApprovalRequest(auth, workspaceId, id) });
  } catch (error) {
    next(error);
  }
});
