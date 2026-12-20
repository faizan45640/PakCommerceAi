import type { StockConflict } from "@pakcommerce/shared";
import { describe, expect, it } from "vitest";

import { conflictCopy, conflictItemName } from "./conflict-copy";

const conflict: StockConflict = {
  linkId: "11111111-1111-4111-8111-111111111111",
  storeId: "22222222-2222-4222-8222-222222222222",
  storeName: "My Shopify",
  provider: "shopify",
  productId: "33333333-3333-4333-8333-333333333333",
  productTitle: "Lawn 3-Piece",
  variantId: "44444444-4444-4444-8444-444444444444",
  variantTitle: "Medium",
  sku: null,
  pakcommerceQuantity: 8,
  storeQuantity: 5,
  detectedAt: null,
};

describe("conflictCopy", () => {
  it("names both numbers on the buttons", () => {
    const copy = conflictCopy(conflict);
    expect(copy.alreadyMatches).toBe(false);
    expect(copy.choices.map((c) => [c.resolution, c.label])).toEqual([
      ["keep_central", "Use 8 from PakCommerce"],
      ["keep_store", "Use 5 from My Shopify"],
    ]);
    expect(copy.pakcommerceCount).toBe("8 pieces");
    expect(copy.storeCount).toBe("5 pieces");
  });

  it("says keeping PakCommerce changes only that store", () => {
    const [keepCentral] = conflictCopy(conflict).choices;
    expect(keepCentral?.confirmTitle).toBe("Set My Shopify to 8?");
    expect(keepCentral?.confirmBody).toEqual([
      "My Shopify will change from 5 to 8 for Lawn 3-Piece · Medium.",
      "PakCommerce and your other stores stay as they are.",
    ]);
  });

  it("says keeping the store's number also updates the other stores", () => {
    const keepStore = conflictCopy(conflict).choices[1];
    expect(keepStore?.confirmTitle).toBe("Set PakCommerce to 5?");
    expect(keepStore?.confirmBody).toContain("Every other store that gets automatic stock updates for this item will also be set to 5.");
  });

  it("is honest that an uncounted item sends 0 to the store", () => {
    const copy = conflictCopy({ ...conflict, pakcommerceQuantity: null });
    expect(copy.pakcommerceCount).toBe("not counted");
    expect(copy.choices[0]?.label).toBe("Use PakCommerce (set store to 0)");
    expect(copy.choices[0]?.confirmBody[0]).toBe(
      "PakCommerce doesn't count stock for Lawn 3-Piece · Medium, so My Shopify will change from 5 to 0.",
    );
    expect(copy.choices[1]?.confirmBody[0]).toBe("PakCommerce will start counting stock for Lawn 3-Piece · Medium at 5.");
  });

  it("offers a single resume when both sides already agree", () => {
    const copy = conflictCopy({ ...conflict, pakcommerceQuantity: 5 });
    expect(copy.alreadyMatches).toBe(true);
    expect(copy.choices).toHaveLength(1);
    expect(copy.choices[0]?.resolution).toBe("keep_central");
    expect(copy.choices[0]?.label).toBe("Resume stock updates");
  });

  it("uses singular pieces and drops a missing option name", () => {
    expect(conflictCopy({ ...conflict, storeQuantity: 1 }).storeCount).toBe("1 piece");
    expect(conflictItemName({ productTitle: "Black Kurta", variantTitle: null })).toBe("Black Kurta");
  });
});
