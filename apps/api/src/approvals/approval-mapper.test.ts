import { approvalRequestSchema } from "@pakcommerce/shared";
import { describe, expect, it } from "vitest";

import { toApprovalRequest, type ApprovalRequestRow } from "./approval-mapper.js";

const VARIANT_ID = "55555555-5555-4555-8555-555555555555";

const row: ApprovalRequestRow = {
  id: "11111111-1111-4111-8111-111111111111",
  workspace_id: "22222222-2222-4222-8222-222222222222",
  seller_id: "33333333-3333-4333-8333-333333333333",
  requested_by: "ai_copilot",
  action_kind: "stock.update",
  action: {
    kind: "stock.update",
    variantId: VARIANT_ID,
    productTitle: "Lawn kurta",
    currentQuantity: 10,
    proposedQuantity: 6,
    reason: null,
  },
  entity_type: "product_variant",
  entity_id: VARIANT_ID,
  reasons: ["ai_changes_stock"],
  status: "pending",
  reviewer_id: null,
  reviewer_note: null,
  failure_reason: null,
  // PostgREST's timestamptz format: microseconds and a +00:00 offset.
  created_at: "2026-12-20T10:00:00.123456+00:00",
  expires_at: "2026-12-21T10:00:00.123456+00:00",
  decided_at: null,
  executed_at: null,
};

describe("toApprovalRequest", () => {
  it("produces a request that satisfies the shared contract", () => {
    const request = toApprovalRequest(row);
    expect(approvalRequestSchema.parse(request)).toEqual(request);
    expect(request).toMatchObject({
      requestedBy: "ai_copilot",
      entityType: "product_variant",
      entityId: VARIANT_ID,
      reasons: ["ai_changes_stock"],
      status: "pending",
    });
  });

  it("keeps the seller's decision fields", () => {
    const request = toApprovalRequest({
      ...row,
      status: "rejected",
      reviewer_id: row.seller_id,
      reviewer_note: "We still have 10",
      decided_at: "2026-12-20T11:00:00+00:00",
    });
    expect(approvalRequestSchema.safeParse(request).success).toBe(true);
    expect(request.reviewerNote).toBe("We still have 10");
  });
});
