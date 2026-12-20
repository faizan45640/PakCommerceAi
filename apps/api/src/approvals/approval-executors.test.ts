import { approvalActionKindValues, type ApprovalRequest } from "@pakcommerce/shared";
import { describe, expect, it } from "vitest";

import {
  runApprovalExecutor,
  stubApprovalExecutors,
  type ApprovalExecutors,
} from "./approval-executors.js";

const VARIANT_ID = "55555555-5555-4555-8555-555555555555";

const request = {
  id: "11111111-1111-4111-8111-111111111111",
  action: {
    kind: "stock.update",
    variantId: VARIANT_ID,
    productTitle: "Lawn kurta",
    currentQuantity: 10,
    proposedQuantity: 6,
    reason: null,
  },
} as ApprovalRequest;

describe("stubApprovalExecutors", () => {
  it("has an executor for every action kind", () => {
    expect(Object.keys(stubApprovalExecutors).sort()).toEqual([...approvalActionKindValues].sort());
  });

  it("changes nothing and tells the seller where to do it by hand", async () => {
    const result = await runApprovalExecutor(stubApprovalExecutors, request);
    expect(result).toEqual({
      outcome: "not_run",
      message:
        "Approved. Doing this automatically isn't connected yet, so nothing was changed. Change the stock from the Inventory page.",
    });
  });
});

describe("runApprovalExecutor", () => {
  const withStock = (executor: ApprovalExecutors["stock.update"]): ApprovalExecutors => ({
    ...stubApprovalExecutors,
    "stock.update": executor,
  });

  it("passes a successful run through", async () => {
    expect(await runApprovalExecutor(withStock(async () => ({ outcome: "executed" })), request)).toEqual({
      outcome: "executed",
    });
  });

  it("turns a thrown error into a failed run with its message", async () => {
    const result = await runApprovalExecutor(
      withStock(async () => {
        throw new Error("Only 2 left in stock");
      }),
      request,
    );
    expect(result).toEqual({ outcome: "failed", message: "Only 2 left in stock" });
  });

  it("keeps failure messages within the stored length", async () => {
    const result = await runApprovalExecutor(
      withStock(async () => ({ outcome: "failed", message: "x".repeat(900) })),
      request,
    );
    expect(result.outcome).toBe("failed");
    expect(result.outcome !== "executed" && result.message.length).toBe(500);
  });
});
