import { describe, expect, it } from "vitest";

import { connectStoreInputSchema } from "./index.js";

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
      expect(parsed.credentials.apiVersion).toBe("2025-01");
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
});
