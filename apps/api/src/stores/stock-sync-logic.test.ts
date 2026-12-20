import { describe, expect, it } from "vitest";

import { decideInboundStockChange } from "./stock-sync-logic.js";

describe("decideInboundStockChange", () => {
  it("ignores an echo where both sides agree", () => {
    expect(decideInboundStockChange({ centralQty: 10, storeQty: 10, lastSyncedQty: 10 })).toBe(
      "noop",
    );
    expect(decideInboundStockChange({ centralQty: 10, storeQty: 10, lastSyncedQty: 4 })).toBe(
      "noop",
    );
  });

  it("applies a store-only change (central still matches the baseline)", () => {
    expect(decideInboundStockChange({ centralQty: 10, storeQty: 7, lastSyncedQty: 10 })).toBe(
      "apply_store",
    );
  });

  it("accepts the store value when there is no baseline yet", () => {
    expect(decideInboundStockChange({ centralQty: 10, storeQty: 7, lastSyncedQty: null })).toBe(
      "apply_store",
    );
  });

  it("ignores a stale store echo when central changed and is waiting for outbound push", () => {
    expect(decideInboundStockChange({ centralQty: 8, storeQty: 10, lastSyncedQty: 10 })).toBe(
      "noop",
    );
  });

  it("flags a conflict when both sides changed to different values", () => {
    expect(decideInboundStockChange({ centralQty: 8, storeQty: 6, lastSyncedQty: 10 })).toBe(
      "flag_conflict",
    );
  });

  it("normalizes negative and fractional quantities", () => {
    expect(decideInboundStockChange({ centralQty: 0, storeQty: -3, lastSyncedQty: null })).toBe(
      "noop",
    );
    expect(decideInboundStockChange({ centralQty: 5, storeQty: 5.4, lastSyncedQty: 5 })).toBe(
      "noop",
    );
  });
});
