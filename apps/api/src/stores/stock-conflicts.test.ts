import { describe, expect, it } from "vitest";

import { toStockConflicts, type ConflictLinkRow } from "./channel-control-service.js";

const STORE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const STORE_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PRODUCT = "11111111-1111-4111-8111-111111111111";
const VARIANT_M = "22222222-2222-4222-8222-222222222222";
const VARIANT_DEFAULT = "33333333-3333-4333-8333-333333333333";

const variants = [
  { id: VARIANT_M, title: "Medium", sku: "LAWN-M", quantity_on_hand: 8 },
  { id: VARIANT_DEFAULT, title: "Default", sku: null, quantity_on_hand: null },
];
const products = [{ id: PRODUCT, title: "Lawn 3-Piece" }];
const stores = [
  { id: STORE_A, name: "My Shopify", provider: "shopify" as const },
  { id: STORE_B, name: "My Woo", provider: "woocommerce" as const },
];

function link(overrides: Partial<ConflictLinkRow>): ConflictLinkRow {
  return {
    id: "44444444-4444-4444-8444-444444444444",
    store_id: STORE_A,
    product_id: PRODUCT,
    variant_id: VARIANT_M,
    conflict_external_qty: 5,
    conflict_detected_at: "2026-12-20T09:00:00.000Z",
    ...overrides,
  };
}

describe("toStockConflicts", () => {
  it("joins a conflict with its product, option and store", () => {
    expect(toStockConflicts([link({})], variants, products, stores)).toEqual([
      {
        linkId: "44444444-4444-4444-8444-444444444444",
        storeId: STORE_A,
        storeName: "My Shopify",
        provider: "shopify",
        productId: PRODUCT,
        productTitle: "Lawn 3-Piece",
        variantId: VARIANT_M,
        variantTitle: "Medium",
        sku: "LAWN-M",
        pakcommerceQuantity: 8,
        storeQuantity: 5,
        detectedAt: "2026-12-20T09:00:00.000Z",
      },
    ]);
  });

  it("keeps every conflicting option, not one per store, newest first", () => {
    const result = toStockConflicts(
      [
        link({ id: "55555555-5555-4555-8555-555555555555", conflict_detected_at: "2026-12-20T08:00:00.000Z" }),
        link({
          id: "66666666-6666-4666-8666-666666666666",
          variant_id: VARIANT_DEFAULT,
          conflict_detected_at: "2026-12-20T10:00:00.000Z",
        }),
        link({ id: "77777777-7777-4777-8777-777777777777", store_id: STORE_B, conflict_detected_at: null }),
      ],
      variants,
      products,
      stores,
    );
    expect(result.map((c) => c.linkId)).toEqual([
      "66666666-6666-4666-8666-666666666666",
      "55555555-5555-4555-8555-555555555555",
      "77777777-7777-4777-8777-777777777777",
    ]);
  });

  it("hides the default option name and keeps an untracked count as null", () => {
    const [conflict] = toStockConflicts([link({ variant_id: VARIANT_DEFAULT })], variants, products, stores);
    expect(conflict?.variantTitle).toBeNull();
    expect(conflict?.pakcommerceQuantity).toBeNull();
  });

  it("drops a conflict whose store, product or option is gone", () => {
    expect(toStockConflicts([link({ store_id: "99999999-9999-4999-8999-999999999999" })], variants, products, stores)).toEqual([]);
    expect(toStockConflicts([link({})], variants, [], stores)).toEqual([]);
    expect(toStockConflicts([link({})], [], products, stores)).toEqual([]);
  });
});
