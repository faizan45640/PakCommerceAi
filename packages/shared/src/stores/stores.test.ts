import { describe, expect, it } from "vitest";

import { connectStoreInputSchema, stockConflictSchema } from "./index.js";

const WORKSPACE_ID = "1f501e85-f3ea-45be-a86f-ccfdcb9d2cec";

describe("stores shared contracts", () => {
  it("accepts and normalizes Shopify store connection input", () => {
    const parsed = connectStoreInputSchema.parse({
      workspaceId: WORKSPACE_ID,
      provider: "shopify",
      storeUrl: "my-shop.myshopify.com/",
      credentials: { accessToken: "shpat_1234567890" },
    });

    expect(parsed.provider).toBe("shopify");
    expect(parsed.storeUrl).toBe("https://my-shop.myshopify.com");
    if (parsed.provider === "shopify") {
      expect(parsed.credentials.apiVersion).toBe("2026-01");
    }
  });

  it("accepts WooCommerce credentials and rejects plain http URLs", () => {
    const parsed = connectStoreInputSchema.parse({
      workspaceId: WORKSPACE_ID,
      provider: "woocommerce",
      storeUrl: "https://shop.example.pk/",
      credentials: { consumerKey: "ck_abcdef", consumerSecret: "cs_123456" },
    });
    expect(parsed.storeUrl).toBe("https://shop.example.pk");

    const bad = connectStoreInputSchema.safeParse({
      workspaceId: WORKSPACE_ID,
      provider: "woocommerce",
      storeUrl: "http://insecure.example.pk",
      credentials: { consumerKey: "ck_abcdef", consumerSecret: "cs_123456" },
    });
    expect(bad.success).toBe(false);
  });

  it("supports mock store with defaults", () => {
    const parsed = connectStoreInputSchema.parse({
      workspaceId: WORKSPACE_ID,
      provider: "mock",
    });
    expect(parsed.storeUrl).toBe("https://demo.pakcommerce.local");
  });

  it("describes a stock conflict with both counts", () => {
    const conflict = {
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
      detectedAt: "2026-12-20T10:00:00.000Z",
    };
    expect(stockConflictSchema.parse(conflict)).toEqual(conflict);
    expect(stockConflictSchema.safeParse({ ...conflict, storeQuantity: null }).success).toBe(false);
    expect(stockConflictSchema.safeParse({ ...conflict, pakcommerceQuantity: null }).success).toBe(true);
  });
});
