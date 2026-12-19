import { describe, expect, it, vi } from "vitest";

import {
  buildCredentialHint,
  createStoreConnector,
  decryptStoreCredentials,
  encryptStoreCredentials,
  StoreConnectorError,
} from "./index.js";

describe("store credential crypto", () => {
  const env = { STORE_CREDENTIALS_KEY: "test-encryption-secret-key-32-bytes" };

  it("encrypts and decrypts credentials with AES-256-GCM", () => {
    const payload = {
      provider: "shopify" as const,
      credentials: { accessToken: "shpat_supersecret1234", apiVersion: "2025-01" },
    };
    const enc = encryptStoreCredentials(payload, env);
    expect(enc).not.toContain("shpat_supersecret1234");
    expect(decryptStoreCredentials(enc, env)).toEqual(payload);
    expect(buildCredentialHint(payload)).toBe("••••1234");
  });

  it("throws config_missing when STORE_CREDENTIALS_KEY is unset", () => {
    expect(() =>
      encryptStoreCredentials({ provider: "mock", credentials: { fixture: "pakistani_apparel" } }, {}),
    ).toThrow(StoreConnectorError);
  });
});

describe("MockStoreConnector", () => {
  it("verifies and returns normalized Pakistani ecommerce products", async () => {
    const connector = createStoreConnector("https://demo.pakcommerce.local", {
      provider: "mock",
      credentials: { fixture: "pakistani_apparel" },
    });
    const info = await connector.verifyConnection();
    expect(info.currency).toBe("PKR");
    const products = await connector.fetchProducts();
    expect(products.length).toBeGreaterThanOrEqual(3);
    expect(products[0]?.variants[0]?.priceAmountMinor).toBeGreaterThan(0);
  });
});

describe("ShopifyStoreConnector", () => {
  it("verifies connection and normalizes products", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ shop: { name: "Lahore Loom", currency: "PKR" } }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            products: [
              {
                id: 55,
                title: "Lawn Suit",
                body_html: "<p>Embroidered <b>summer</b> lawn</p>",
                vendor: "Zari",
                status: "active",
                tags: "lawn, summer",
                variants: [
                  {
                    id: 99,
                    title: "Medium",
                    sku: "LAWN-M",
                    price: "3499.00",
                    inventory_management: "shopify",
                    inventory_quantity: 8,
                  },
                ],
              },
            ],
          }),
          { status: 200 },
        ),
      );

    const connector = createStoreConnector(
      "https://lahore-loom.myshopify.com",
      { provider: "shopify", credentials: { accessToken: "shpat_12345678", apiVersion: "2025-01" } },
      fetchMock,
    );

    const info = await connector.verifyConnection();
    expect(info).toEqual({ storeName: "Lahore Loom", currency: "PKR" });

    const products = await connector.fetchProducts();
    expect(products).toHaveLength(1);
    expect(products[0]).toMatchObject({
      externalId: "55",
      title: "Lawn Suit",
      description: "Embroidered summer lawn",
      status: "active",
      tags: ["lawn", "summer"],
    });
    expect(products[0]?.variants[0]).toMatchObject({
      externalId: "99",
      sku: "LAWN-M",
      priceAmountMinor: 349900,
      quantityOnHand: 8,
      trackInventory: true,
    });
  });

  it("maps 401 to auth_failed", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response("", { status: 401 }));
    const connector = createStoreConnector(
      "https://bad.myshopify.com",
      { provider: "shopify", credentials: { accessToken: "shpat_invalid", apiVersion: "2025-01" } },
      fetchMock,
    );
    await expect(connector.verifyConnection()).rejects.toMatchObject({ code: "auth_failed" });
  });
});

describe("WooCommerceStoreConnector", () => {
  it("normalizes simple and variable products", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify([{ id: 1 }]), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            {
              id: 20,
              name: "Winter Shawl",
              description: "<p>Soft wool</p>",
              status: "publish",
              type: "simple",
              sku: "SHAWL-1",
              price: "2500",
              regular_price: "3000",
              sale_price: "2500",
              manage_stock: true,
              stock_quantity: 4,
              tags: [{ name: "winter" }],
            },
          ]),
          { status: 200 },
        ),
      );

    const connector = createStoreConnector(
      "https://shop.example.pk",
      { provider: "woocommerce", credentials: { consumerKey: "ck_123456", consumerSecret: "cs_abcdef" } },
      fetchMock,
    );

    expect((await connector.verifyConnection()).storeName).toBe("shop.example.pk");
    const products = await connector.fetchProducts();
    expect(products[0]).toMatchObject({
      externalId: "20",
      title: "Winter Shawl",
      description: "Soft wool",
      status: "active",
      tags: ["winter"],
    });
    expect(products[0]?.variants[0]).toMatchObject({
      sku: "SHAWL-1",
      priceAmountMinor: 250000,
      compareAtAmountMinor: 300000,
      quantityOnHand: 4,
      trackInventory: true,
    });
  });
});
