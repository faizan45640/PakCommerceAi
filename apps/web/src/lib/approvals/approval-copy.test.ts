import {
  approvalActionSchema,
  approvalReasonValues,
  approvalStatusValues,
  type ApprovalAction,
  type ApprovalDecisionResult,
} from "@pakcommerce/shared/approvals";
import { describe, expect, it } from "vitest";

import {
  approvalRecordLink,
  approvalStatusLabel,
  approvalTitle,
  decisionFeedback,
  expiryLabel,
  orderRef,
  reasonLabel,
  requesterLabel,
} from "./approval-copy";

const ORDER = "1a2b3c4d-0000-4000-8000-000000000001";
const VARIANT = "1a2b3c4d-0000-4000-8000-000000000002";
const PRODUCT = "1a2b3c4d-0000-4000-8000-000000000003";
const pkr = (amountMinor: number) => ({ amountMinor, currency: "PKR" as const });

/** One valid action of every kind, checked against the contract so the fixtures can't drift. */
const ACTIONS: Record<ApprovalAction["kind"], ApprovalAction> = {
  "order.confirm_ai_draft": approvalActionSchema.parse({
    kind: "order.confirm_ai_draft",
    orderId: ORDER,
    conversationId: null,
    orderTotal: pkr(450_000),
    itemCount: 2,
  }),
  "stock.update": approvalActionSchema.parse({
    kind: "stock.update",
    variantId: VARIANT,
    productTitle: "Lawn kurta",
    currentQuantity: 12,
    proposedQuantity: 5,
    reason: null,
  }),
  "courier.book_shipment": approvalActionSchema.parse({
    kind: "courier.book_shipment",
    orderId: ORDER,
    courier: "TCS",
    paymentMethod: "cod",
    orderTotal: pkr(2_500_000),
  }),
  "courier.cancel_shipment": approvalActionSchema.parse({
    kind: "courier.cancel_shipment",
    orderId: ORDER,
    courier: "Leopards",
    trackingNumber: "LP123",
    reason: null,
  }),
  "product.update_price": approvalActionSchema.parse({
    kind: "product.update_price",
    variantId: VARIANT,
    productTitle: "Lawn kurta",
    variantTitle: "Medium",
    currentPrice: pkr(420_000),
    proposedPrice: pkr(380_000),
    proposedCompareAtPrice: null,
    reason: null,
  }),
  "product.update_product": approvalActionSchema.parse({
    kind: "product.update_product",
    productId: PRODUCT,
    productTitle: "Lawn kurta",
    current: { title: "Lawn kurta", tags: [] },
    changes: { title: "Lawn kurta 3-piece", tags: ["summer"] },
    reason: null,
  }),
};

describe("approvalTitle", () => {
  it("says what each action does in one line", () => {
    expect(Object.values(ACTIONS).map(approvalTitle)).toEqual([
      "Confirm order #1A2B3C4D (Rs 4,500, 2 items)",
      "Change the stock of Lawn kurta from 12 to 5",
      "Book TCS for order #1A2B3C4D (cash on delivery, Rs 25,000)",
      "Cancel the Leopards shipment LP123 for order #1A2B3C4D",
      "Change the price of Lawn kurta (Medium) to Rs 3,800",
      "Edit the title and tags of Lawn kurta",
    ]);
  });

  it("uses the singular for one item and a plain name without a variant", () => {
    expect(approvalTitle({ ...ACTIONS["order.confirm_ai_draft"], itemCount: 1 } as ApprovalAction)).toBe(
      "Confirm order #1A2B3C4D (Rs 4,500, 1 item)",
    );
    expect(approvalTitle({ ...ACTIONS["product.update_price"], variantTitle: null } as ApprovalAction)).toBe(
      "Change the price of Lawn kurta to Rs 3,800",
    );
  });
});

describe("product edit titles", () => {
  it("names the fields in a fixed order, as the stored jsonb may reorder them", () => {
    const stored = { ...ACTIONS["product.update_product"], changes: { tags: ["summer"], title: "Lawn kurta 3-piece" } };
    expect(approvalTitle(stored as ApprovalAction)).toBe("Edit the title and tags of Lawn kurta");
  });
});

describe("labels", () => {
  it("has a sentence for every reason and status", () => {
    for (const reason of approvalReasonValues) expect(reasonLabel(reason)).toMatch(/\w/);
    for (const status of approvalStatusValues) expect(approvalStatusLabel(status).label).toMatch(/\w/);
  });

  it("states the high-value threshold in rupees", () => {
    expect(reasonLabel("cod_high_value")).toBe("Cash on delivery of Rs 20,000 or more");
  });

  it("never calls an approved-but-not-run request done", () => {
    expect(approvalStatusLabel("approved").label).toBe("Approved, not applied yet");
    expect(approvalStatusLabel("executed").tone).toBe("success");
  });

  it("names who asked", () => {
    expect(requesterLabel("ai_copilot")).toBe("Rafiq (AI assistant)");
    expect(requesterLabel("ai_sales_agent")).toBe("WhatsApp AI agent");
    expect(requesterLabel("system")).toBe("Automation");
  });

  it("shortens order ids like the Orders pages", () => {
    expect(orderRef(ORDER)).toBe("#1A2B3C4D");
  });
});

describe("expiryLabel", () => {
  const now = new Date("2026-12-20T10:00:00Z");
  const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000).toISOString();

  it("counts hours, then minutes, then says now", () => {
    expect(expiryLabel(at(23 * 60 + 30), now)).toEqual({ label: "Expires in 23 hours", urgent: false });
    expect(expiryLabel(at(90), now)).toEqual({ label: "Expires in 1 hour", urgent: true });
    expect(expiryLabel(at(1), now)).toEqual({ label: "Expires in 1 minute", urgent: true });
    expect(expiryLabel(at(-5), now)).toEqual({ label: "Expiring now", urgent: true });
  });
});

describe("approvalRecordLink", () => {
  it("links orders and products, and falls back to the list for a variant", () => {
    expect(approvalRecordLink(ACTIONS["courier.book_shipment"])).toEqual({
      href: `/dashboard/orders/${ORDER}`,
      label: "Open order #1A2B3C4D",
    });
    expect(approvalRecordLink(ACTIONS["product.update_product"]).href).toBe(`/dashboard/products/${PRODUCT}`);
    expect(approvalRecordLink(ACTIONS["stock.update"]).href).toBe("/dashboard/inventory");
  });
});

describe("decisionFeedback", () => {
  const result = (status: string, execution: ApprovalDecisionResult["execution"]) =>
    ({ request: { status }, execution }) as unknown as ApprovalDecisionResult;

  it("says a rejection changed nothing", () => {
    expect(decisionFeedback(result("rejected", null))).toEqual({
      tone: "success",
      title: "Rejected. Nothing was changed.",
    });
  });

  it("passes on the server's message when the action isn't automatic yet", () => {
    expect(decisionFeedback(result("approved", { outcome: "not_run", message: "Do it by hand." }))).toEqual({
      tone: "warning",
      title: "Approved.",
      description: "Do it by hand.",
    });
  });

  it("reports done and failed runs", () => {
    expect(decisionFeedback(result("executed", { outcome: "executed", message: null })).title).toBe(
      "Approved and done.",
    );
    expect(decisionFeedback(result("failed", { outcome: "failed", message: "Out of stock." }))).toEqual({
      tone: "error",
      title: "Approved, but it couldn't be applied.",
      description: "Out of stock.",
    });
  });
});
