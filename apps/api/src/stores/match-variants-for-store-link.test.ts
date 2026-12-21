import { describe, expect, it } from "vitest";

import { matchVariantsForStoreLink } from "./store-service.js";

describe("matchVariantsForStoreLink", () => {
  it("matches by SKU first", () => {
    const pairs = matchVariantsForStoreLink(
      [
        { externalId: "e1", title: "Red", sku: "SKU-RED" },
        { externalId: "e2", title: "Blue", sku: "SKU-BLUE" },
      ],
      [
        { id: "c-blue", title: "Something", sku: "sku-blue" },
        { id: "c-red", title: "Other", sku: "sku-red" },
      ],
    );
    expect(pairs).toEqual([
      { externalId: "e1", variantId: "c-red" },
      { externalId: "e2", variantId: "c-blue" },
    ]);
  });

  it("falls back to title when SKUs are missing", () => {
    const pairs = matchVariantsForStoreLink(
      [
        { externalId: "e1", title: "Default Title", sku: null },
        { externalId: "e2", title: "Large", sku: "" },
      ],
      [
        { id: "c1", title: "Large", sku: null },
        { id: "c2", title: "Default Title", sku: null },
      ],
    );
    expect(pairs).toEqual([
      { externalId: "e1", variantId: "c2" },
      { externalId: "e2", variantId: "c1" },
    ]);
  });

  it("pairs a single leftover store variant with a single leftover central variant", () => {
    const pairs = matchVariantsForStoreLink(
      [{ externalId: "woo-1", title: "Default", sku: null }],
      [{ id: "central-1", title: "Size M", sku: null }],
    );
    expect(pairs).toEqual([{ externalId: "woo-1", variantId: "central-1" }]);
  });

  it("pairs remaining unmatched variants by order", () => {
    const pairs = matchVariantsForStoreLink(
      [
        { externalId: "e1", title: "A", sku: null },
        { externalId: "e2", title: "B", sku: null },
      ],
      [
        { id: "c1", title: "X", sku: null },
        { id: "c2", title: "Y", sku: null },
      ],
    );
    expect(pairs).toEqual([
      { externalId: "e1", variantId: "c1" },
      { externalId: "e2", variantId: "c2" },
    ]);
  });
});
