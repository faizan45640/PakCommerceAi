import { describe, expect, it } from "vitest";

import {
  importResultSentence,
  importStatusLabel,
  importToast,
  stockSentMessage,
  storeConnectionLabel,
} from "./sync-log-copy";

const base = {
  status: "succeeded" as const,
  fetchedCount: 12,
  createdCount: 3,
  updatedCount: 9,
  skippedCount: 0,
  errorSummary: null,
};

describe("importResultSentence", () => {
  it("says what came in, in words", () => {
    expect(importResultSentence(base)).toBe("Brought in 12 products: 3 new, 9 updated.");
  });

  it("explains products that were left out", () => {
    expect(
      importResultSentence({ ...base, status: "partial", fetchedCount: 4, createdCount: 1, updatedCount: 2, skippedCount: 1 }),
    ).toBe(
      "Brought in 3 products: 1 new, 2 updated. 1 product was left out because it has no sizes or prices, or couldn't be read.",
    );
  });

  it("handles an empty store", () => {
    expect(importResultSentence({ ...base, fetchedCount: 0, createdCount: 0, updatedCount: 0 })).toBe(
      "The store has no products yet, so there was nothing to bring in.",
    );
  });

  it("passes the store's own error through when the run failed", () => {
    expect(importResultSentence({ ...base, status: "failed", errorSummary: "Shopify said: invalid token" })).toBe(
      "Couldn't bring products in. Shopify said: invalid token",
    );
    expect(importResultSentence({ ...base, status: "failed" })).toBe("Couldn't bring products in. The store didn't answer.");
  });

  it("never uses raw count words", () => {
    const text = importResultSentence({ ...base, skippedCount: 2 });
    expect(text).not.toMatch(/fetched|skipped|sync/i);
  });
});

describe("labels", () => {
  it("names import runs and store connections plainly", () => {
    expect(importStatusLabel("partial")).toEqual({ label: "Done, some left out", tone: "warning" });
    expect(storeConnectionLabel("error")).toEqual({ label: "Can't reach store", tone: "bad" });
  });

  it("prefixes the toast with the store name", () => {
    expect(importToast("My Shopify", base)).toBe("My Shopify: Brought in 12 products: 3 new, 9 updated.");
  });
});

describe("stockSentMessage", () => {
  it("says where stock went", () => {
    expect(stockSentMessage({ updated: 2, failed: 0, errors: [] }, "My Shopify")).toEqual({
      text: "Sent the current stock for 2 items to My Shopify.",
      tone: "success",
    });
    expect(stockSentMessage({ updated: 1, failed: 0, errors: [] }).text).toBe("Sent the current stock for 1 item to your stores.");
  });

  it("reports partial failures with the first problem", () => {
    expect(stockSentMessage({ updated: 1, failed: 2, errors: ["Shopify said: not found"] }).text).toBe(
      "Sent stock for 1 item. 2 couldn't be sent. First problem: Shopify said: not found",
    );
  });

  it("explains when there was nowhere to send", () => {
    expect(stockSentMessage({ updated: 0, failed: 0, errors: [] }, "My Shopify")).toEqual({
      text: "Nothing was sent: it isn't listed on My Shopify, or stock updates there are paused.",
      tone: "info",
    });
  });

  it("explains specific skip reasons when provided", () => {
    expect(
      stockSentMessage(
        {
          updated: 0,
          failed: 0,
          skipReasons: { notListed: 0, paused: 0, conflict: 0, untracked: 2 },
          errors: [],
        },
        "My Shopify",
      ),
    ).toEqual({
      text: "Nothing was sent: stock tracking is off for this product. Enable tracking and set a quantity first.",
      tone: "warning",
    });

    expect(
      stockSentMessage(
        {
          updated: 0,
          failed: 0,
          skipReasons: { notListed: 0, paused: 0, conflict: 1, untracked: 0 },
          errors: [],
        },
        "My Woo",
      ),
    ).toEqual({
      text: "Nothing was sent: resolve the open stock conflict on My Woo first.",
      tone: "warning",
    });

    expect(
      stockSentMessage(
        {
          updated: 0,
          failed: 0,
          skipReasons: { notListed: 0, paused: 1, conflict: 0, untracked: 0 },
          errors: [],
        },
        "My Shopify",
      ),
    ).toEqual({
      text: "Nothing was sent: stock updates are paused on My Shopify.",
      tone: "info",
    });
  });
});
