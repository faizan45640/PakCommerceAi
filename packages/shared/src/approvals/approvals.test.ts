import { describe, expect, it } from "vitest";

import {
  APPROVAL_TRANSITION_EDGES,
  APPROVAL_TTL_HOURS,
  COD_HIGH_VALUE_THRESHOLD_MINOR,
  approvalActionSchema,
  approvalDecisionInputSchema,
  approvalDecisionResultSchema,
  approvalExecutionSchema,
  approvalSearchQuerySchema,
  approvalDiff,
  changedProductFields,
  approvalEntityOf,
  approvalExpiresAt,
  approvalRequestSchema,
  approvalRequirement,
  approvalStatusValues,
  assertApprovalTransition,
  canTransitionApproval,
  createApprovalRequestInputSchema,
  formatRupees,
  isApprovalExpired,
  type ApprovalAction,
} from "./index.js";

const NOW = "2026-12-20T10:00:00.000Z";
const ID = "11111111-1111-4111-8111-111111111111";
const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const SELLER_ID = "33333333-3333-4333-8333-333333333333";
const ORDER_ID = "44444444-4444-4444-8444-444444444444";
const VARIANT_ID = "55555555-5555-4555-8555-555555555555";
const CONVERSATION_ID = "66666666-6666-4666-8666-666666666666";

const pkr = (amountMinor: number) => ({ amountMinor, currency: "PKR" as const });

const confirmDraft: ApprovalAction = {
  kind: "order.confirm_ai_draft",
  orderId: ORDER_ID,
  conversationId: CONVERSATION_ID,
  orderTotal: pkr(450_000),
  itemCount: 2,
};

const stockUpdate: ApprovalAction = {
  kind: "stock.update",
  variantId: VARIANT_ID,
  productTitle: "Lawn kurta",
  currentQuantity: 4,
  proposedQuantity: 12,
  reason: "Carton received",
};

const book = (overrides: Partial<Extract<ApprovalAction, { kind: "courier.book_shipment" }>> = {}) =>
  ({
    kind: "courier.book_shipment",
    orderId: ORDER_ID,
    courier: "Leopards",
    paymentMethod: "cod",
    orderTotal: pkr(300_000),
    ...overrides,
  }) satisfies ApprovalAction;

const cancelShipment: ApprovalAction = {
  kind: "courier.cancel_shipment",
  orderId: ORDER_ID,
  courier: "TCS",
  trackingNumber: "TCS123456",
  reason: null,
};

function request(overrides: Record<string, unknown> = {}) {
  return {
    id: ID,
    workspaceId: WORKSPACE_ID,
    sellerId: SELLER_ID,
    requestedBy: "ai_copilot",
    action: stockUpdate,
    entityType: "product_variant",
    entityId: VARIANT_ID,
    reasons: ["ai_changes_stock"],
    status: "pending",
    reviewerId: null,
    reviewerNote: null,
    failureReason: null,
    createdAt: NOW,
    expiresAt: approvalExpiresAt(NOW),
    decidedAt: null,
    executedAt: null,
    ...overrides,
  };
}

describe("approvalRequirement", () => {
  it("never holds back a seller's own action", () => {
    for (const action of [confirmDraft, stockUpdate, book(), cancelShipment]) {
      expect(approvalRequirement(action, { requestedBy: "seller" })).toEqual({
        required: false,
        reasons: [],
      });
    }
  });

  it("holds an AI order confirmation unless the sales agent is on auto-confirm", () => {
    expect(approvalRequirement(confirmDraft, { requestedBy: "ai_sales_agent" })).toEqual({
      required: true,
      reasons: ["ai_confirms_order"],
    });
    expect(
      approvalRequirement(confirmDraft, { requestedBy: "ai_sales_agent", autoConfirmOrders: false })
        .required,
    ).toBe(true);
    expect(
      approvalRequirement(confirmDraft, { requestedBy: "ai_sales_agent", autoConfirmOrders: true }),
    ).toEqual({ required: false, reasons: [] });
  });

  it("always holds a copilot order confirmation, even with auto-confirm on", () => {
    expect(
      approvalRequirement(confirmDraft, { requestedBy: "ai_copilot", autoConfirmOrders: true }),
    ).toEqual({ required: true, reasons: ["ai_confirms_order"] });
  });

  it("always holds an AI stock change", () => {
    for (const requestedBy of ["ai_copilot", "ai_sales_agent"] as const) {
      expect(approvalRequirement(stockUpdate, { requestedBy })).toEqual({
        required: true,
        reasons: ["ai_changes_stock"],
      });
    }
    expect(approvalRequirement(stockUpdate, { requestedBy: "system" }).required).toBe(false);
  });

  it("lets an ordinary COD booking and any prepaid booking through", () => {
    expect(approvalRequirement(book(), { requestedBy: "system", customerTags: ["repeat"] }).required).toBe(
      false,
    );
    expect(
      approvalRequirement(book({ paymentMethod: "prepaid", orderTotal: pkr(9_000_000) }), {
        requestedBy: "system",
        customerTags: ["flagged", "has_returns"],
      }).required,
    ).toBe(false);
  });

  it("holds a COD booking at or above the high-value threshold", () => {
    expect(
      approvalRequirement(book({ orderTotal: pkr(COD_HIGH_VALUE_THRESHOLD_MINOR - 1) }), {
        requestedBy: "system",
      }).required,
    ).toBe(false);
    expect(
      approvalRequirement(book({ orderTotal: pkr(COD_HIGH_VALUE_THRESHOLD_MINOR) }), {
        requestedBy: "system",
      }),
    ).toEqual({ required: true, reasons: ["cod_high_value"] });
  });

  it("holds a COD booking for a flagged or returning customer, listing every reason", () => {
    expect(
      approvalRequirement(book({ orderTotal: pkr(COD_HIGH_VALUE_THRESHOLD_MINOR) }), {
        requestedBy: "ai_copilot",
        customerTags: ["flagged", "has_returns"],
      }),
    ).toEqual({
      required: true,
      reasons: ["cod_high_value", "customer_flagged", "customer_has_returns"],
    });
  });

  it("always holds cancelling a booked shipment", () => {
    for (const requestedBy of ["ai_copilot", "ai_sales_agent", "system"] as const) {
      expect(approvalRequirement(cancelShipment, { requestedBy })).toEqual({
        required: true,
        reasons: ["cancels_booked_shipment"],
      });
    }
  });
});

describe("approval lifecycle", () => {
  it("only lets a seller approve or reject a pending request", () => {
    expect(canTransitionApproval("pending", "approved", "seller")).toBe(true);
    expect(canTransitionApproval("pending", "rejected", "seller")).toBe(true);
    expect(canTransitionApproval("pending", "approved", "system")).toBe(false);
    expect(canTransitionApproval("pending", "rejected", "system")).toBe(false);
  });

  it("only lets the system expire, execute or fail", () => {
    expect(canTransitionApproval("pending", "expired", "system")).toBe(true);
    expect(canTransitionApproval("pending", "expired", "seller")).toBe(false);
    expect(canTransitionApproval("approved", "executed", "system")).toBe(true);
    expect(canTransitionApproval("approved", "failed", "system")).toBe(true);
    expect(canTransitionApproval("approved", "executed", "seller")).toBe(false);
  });

  it("never runs an action that was not approved first", () => {
    expect(canTransitionApproval("pending", "executed", "system")).toBe(false);
    expect(canTransitionApproval("rejected", "executed", "system")).toBe(false);
    expect(canTransitionApproval("expired", "executed", "system")).toBe(false);
  });

  it("treats rejected, expired, executed and failed as final", () => {
    for (const from of ["rejected", "expired", "executed", "failed"] as const) {
      for (const to of approvalStatusValues) {
        expect(canTransitionApproval(from, to, "seller")).toBe(false);
        expect(canTransitionApproval(from, to, "system")).toBe(false);
      }
    }
  });

  it("lists exactly the edges of the map", () => {
    expect(APPROVAL_TRANSITION_EDGES).toEqual([
      ["pending", "approved"],
      ["pending", "rejected"],
      ["pending", "expired"],
      ["approved", "executed"],
      ["approved", "failed"],
    ]);
  });

  it("throws on an illegal move", () => {
    expect(() => assertApprovalTransition("pending", "executed", "system")).toThrow(
      "Illegal approval transition by system: pending → executed",
    );
    expect(() => assertApprovalTransition("pending", "approved", "seller")).not.toThrow();
  });

  it("expires a pending request after the TTL, and nothing else", () => {
    const expiresAt = approvalExpiresAt(NOW);
    expect(Date.parse(expiresAt) - Date.parse(NOW)).toBe(APPROVAL_TTL_HOURS * 3_600_000);

    const justBefore = new Date(Date.parse(expiresAt) - 1);
    expect(isApprovalExpired({ status: "pending", expiresAt }, justBefore)).toBe(false);
    expect(isApprovalExpired({ status: "pending", expiresAt }, new Date(expiresAt))).toBe(true);
    expect(isApprovalExpired({ status: "approved", expiresAt }, new Date(expiresAt))).toBe(false);
  });
});

describe("approval shapes", () => {
  it("names the record each action changes", () => {
    expect(approvalEntityOf(stockUpdate)).toEqual({ type: "product_variant", id: VARIANT_ID });
    expect(approvalEntityOf(confirmDraft)).toEqual({ type: "order", id: ORDER_ID });
    expect(approvalEntityOf(book())).toEqual({ type: "order", id: ORDER_ID });
    expect(approvalEntityOf(cancelShipment)).toEqual({ type: "order", id: ORDER_ID });
  });

  it("refuses an unknown action kind and a negative stock proposal", () => {
    expect(approvalActionSchema.safeParse({ ...stockUpdate, kind: "price.update" }).success).toBe(false);
    expect(approvalActionSchema.safeParse({ ...stockUpdate, proposedQuantity: -1 }).success).toBe(false);
  });

  it("accepts a pending request", () => {
    expect(approvalRequestSchema.safeParse(request()).success).toBe(true);
  });

  it("refuses a request whose entity is not the one the action changes", () => {
    expect(approvalRequestSchema.safeParse(request({ entityType: "order", entityId: ORDER_ID })).success).toBe(
      false,
    );
  });

  it("refuses a request with no reason or raised by a seller", () => {
    expect(approvalRequestSchema.safeParse(request({ reasons: [] })).success).toBe(false);
    expect(approvalRequestSchema.safeParse(request({ requestedBy: "seller" })).success).toBe(false);
  });

  it("ties reviewer, executedAt and failureReason to the status", () => {
    const decided = { reviewerId: SELLER_ID, decidedAt: NOW };
    expect(approvalRequestSchema.safeParse(request({ status: "approved", ...decided })).success).toBe(true);
    expect(approvalRequestSchema.safeParse(request({ status: "approved" })).success).toBe(false);
    expect(approvalRequestSchema.safeParse(request({ status: "expired" })).success).toBe(true);
    expect(approvalRequestSchema.safeParse(request({ status: "pending", ...decided })).success).toBe(false);

    expect(
      approvalRequestSchema.safeParse(request({ status: "executed", ...decided, executedAt: NOW })).success,
    ).toBe(true);
    expect(approvalRequestSchema.safeParse(request({ status: "executed", ...decided })).success).toBe(false);

    expect(
      approvalRequestSchema.safeParse(request({ status: "failed", ...decided, failureReason: "Out of stock" }))
        .success,
    ).toBe(true);
    expect(approvalRequestSchema.safeParse(request({ status: "failed", ...decided })).success).toBe(false);
  });

  it("validates create and decision inputs", () => {
    expect(
      createApprovalRequestInputSchema.safeParse({
        workspaceId: WORKSPACE_ID,
        requestedBy: "ai_sales_agent",
        action: confirmDraft,
      }).success,
    ).toBe(true);
    expect(
      createApprovalRequestInputSchema.safeParse({
        workspaceId: WORKSPACE_ID,
        requestedBy: "seller",
        action: confirmDraft,
      }).success,
    ).toBe(false);

    expect(approvalDecisionInputSchema.safeParse({ workspaceId: WORKSPACE_ID, decision: "approve" }).success).toBe(
      true,
    );
    expect(
      approvalDecisionInputSchema.safeParse({ workspaceId: WORKSPACE_ID, decision: "reject", note: "x".repeat(501) })
        .success,
    ).toBe(false);
  });
});

describe("approvalDiff", () => {
  it("shows the stock change as before and after", () => {
    expect(approvalDiff(stockUpdate)).toEqual([{ field: "Lawn kurta on hand", before: "4", after: "12" }]);
  });

  it("shows what confirming and shipping change", () => {
    expect(approvalDiff(confirmDraft)[0]).toEqual({ field: "Order status", before: "draft", after: "confirmed" });
    expect(approvalDiff(book())).toEqual([
      { field: "Shipment", before: "not booked", after: "booked with Leopards" },
    ]);
    expect(approvalDiff(cancelShipment)).toEqual([
      { field: "Shipment", before: "booked with TCS (TCS123456)", after: "cancelled" },
    ]);
  });
});

const PRODUCT_ID = "77777777-7777-4777-8777-777777777777";

const priceUpdate: ApprovalAction = {
  kind: "product.update_price",
  variantId: VARIANT_ID,
  productTitle: "Lawn kurta",
  variantTitle: "Medium",
  currentPrice: pkr(420_000),
  proposedPrice: pkr(380_000),
  proposedCompareAtPrice: null,
  reason: "Eid sale",
};

const productUpdate: ApprovalAction = {
  kind: "product.update_product",
  productId: PRODUCT_ID,
  productTitle: "Lawn kurta",
  current: { title: "Lawn kurta", status: "active" },
  changes: { title: "Lawn kurta (Eid edition)", status: "archived" },
  reason: null,
};

describe("Rafiq's price and product edits (FR-08, FR-18)", () => {
  it("always holds an AI price or product change", () => {
    for (const requestedBy of ["ai_copilot", "ai_sales_agent"] as const) {
      expect(approvalRequirement(priceUpdate, { requestedBy })).toEqual({
        required: true,
        reasons: ["ai_changes_price"],
      });
      expect(approvalRequirement(productUpdate, { requestedBy })).toEqual({
        required: true,
        reasons: ["ai_changes_product"],
      });
    }
  });

  it("does not hold the seller or automation", () => {
    for (const requestedBy of ["seller", "system"] as const) {
      expect(approvalRequirement(priceUpdate, { requestedBy }).required).toBe(false);
      expect(approvalRequirement(productUpdate, { requestedBy }).required).toBe(false);
    }
  });

  it("names the variant for a price and the product for details", () => {
    expect(approvalEntityOf(priceUpdate)).toEqual({ type: "product_variant", id: VARIANT_ID });
    expect(approvalEntityOf(productUpdate)).toEqual({ type: "product", id: PRODUCT_ID });
  });

  it("accepts both actions and refuses a zero price", () => {
    expect(approvalActionSchema.safeParse(priceUpdate).success).toBe(true);
    expect(approvalActionSchema.safeParse(productUpdate).success).toBe(true);
    expect(approvalActionSchema.safeParse({ ...priceUpdate, proposedPrice: pkr(0) }).success).toBe(false);
  });

  it("refuses a product edit that changes nothing or lacks a current value", () => {
    expect(approvalActionSchema.safeParse({ ...productUpdate, changes: {} }).success).toBe(false);
    expect(
      approvalActionSchema.safeParse({ ...productUpdate, current: { title: "Lawn kurta" } }).success,
    ).toBe(false);
    expect(
      approvalActionSchema.safeParse({ ...productUpdate, changes: { status: "deleted" } }).success,
    ).toBe(false);
  });

  it("accepts a stored request for each, with a matching entity", () => {
    expect(
      approvalRequestSchema.safeParse(
        request({ action: priceUpdate, reasons: ["ai_changes_price"] }),
      ).success,
    ).toBe(true);
    expect(
      approvalRequestSchema.safeParse(
        request({ action: productUpdate, entityType: "product", entityId: PRODUCT_ID, reasons: ["ai_changes_product"] }),
      ).success,
    ).toBe(true);
  });

  it("shows prices in rupees and each changed field before and after", () => {
    expect(approvalDiff(priceUpdate)).toEqual([
      { field: "Lawn kurta (Medium) price", before: "Rs 4,200", after: "Rs 3,800" },
    ]);
    expect(approvalDiff({ ...priceUpdate, proposedCompareAtPrice: pkr(420_000) })[1]).toEqual({
      field: "Lawn kurta (Medium) compare-at price",
      before: "unchanged",
      after: "Rs 4,200",
    });
    expect(approvalDiff(productUpdate)).toEqual([
      { field: "Lawn kurta title", before: "Lawn kurta", after: "Lawn kurta (Eid edition)" },
      { field: "Lawn kurta status", before: "active", after: "archived" },
    ]);
    expect(
      approvalDiff({
        ...productUpdate,
        current: { tags: [], description: null },
        changes: { tags: ["eid", "lawn"], description: "Soft lawn" },
      } as ApprovalAction),
    ).toEqual([
      { field: "Lawn kurta description", before: "(empty)", after: "Soft lawn" },
      { field: "Lawn kurta tags", before: "(none)", after: "eid, lawn" },
    ]);
  });

  it("lists changed product fields in a fixed order, whatever order the stored jsonb has", () => {
    expect(changedProductFields({ tags: ["eid"], status: "draft", title: "Kurta" })).toEqual(["title", "status", "tags"]);
    expect(changedProductFields({ description: null })).toEqual(["description"]);
  });

  it("formats rupees with grouping and paisa", () => {
    expect(formatRupees(0)).toBe("Rs 0");
    expect(formatRupees(420_000)).toBe("Rs 4,200");
    expect(formatRupees(123_456_789)).toBe("Rs 1,234,567.89");
    expect(formatRupees(5)).toBe("Rs 0.05");
  });
});

describe("API shapes (T-093)", () => {
  it("the list query defaults to 25 newest and filters by status", () => {
    expect(approvalSearchQuerySchema.parse({ workspaceId: WORKSPACE_ID })).toEqual({
      workspaceId: WORKSPACE_ID,
      limit: 25,
    });
    expect(
      approvalSearchQuerySchema.parse({ workspaceId: WORKSPACE_ID, statuses: ["pending"], limit: 5 }).statuses,
    ).toEqual(["pending"]);
    expect(approvalSearchQuerySchema.safeParse({ workspaceId: WORKSPACE_ID, statuses: [] }).success).toBe(false);
    expect(approvalSearchQuerySchema.safeParse({ workspaceId: WORKSPACE_ID, limit: 101 }).success).toBe(false);
  });

  it("an execution result says what happened, with a message when it didn't run", () => {
    expect(approvalExecutionSchema.parse({ outcome: "not_run", message: "Do it by hand." }).outcome).toBe("not_run");
    expect(approvalExecutionSchema.safeParse({ outcome: "skipped", message: null }).success).toBe(false);
  });

  it("a decision result carries the request and a nullable execution", () => {
    const request = {
      id: ID,
      workspaceId: WORKSPACE_ID,
      sellerId: SELLER_ID,
      requestedBy: "ai_copilot",
      action: {
        kind: "stock.update",
        variantId: VARIANT_ID,
        productTitle: "Lawn kurta",
        currentQuantity: 10,
        proposedQuantity: 6,
        reason: null,
      },
      entityType: "product_variant",
      entityId: VARIANT_ID,
      reasons: ["ai_changes_stock"],
      status: "rejected",
      reviewerId: SELLER_ID,
      reviewerNote: null,
      failureReason: null,
      createdAt: NOW,
      expiresAt: "2026-12-21T10:00:00.000Z",
      decidedAt: NOW,
      executedAt: null,
    };
    expect(approvalDecisionResultSchema.safeParse({ request, execution: null }).success).toBe(true);
  });
});
