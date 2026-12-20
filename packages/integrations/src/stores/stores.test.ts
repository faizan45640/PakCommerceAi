import { describe, expect, it, vi } from "vitest";

import { buildCredentialHint, createStoreConnector } from "./index.js";

describe("store credential hint", () => {
  it("shows only the last four characters of the secret", () => {
    const payload = {
      provider: "shopify" as const,
      credentials: { accessToken: "shpat_supersecret1234", apiVersion: "2025-01" },
    };
    expect(buildCredentialHint(payload)).toBe("••••1234");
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
        new Response(JSON.stringify({ id: "woocommerce_currency", value: "PKR" }), { status: 200 }),
      )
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

    const info = await connector.verifyConnection();
    expect(info.storeName).toBe("shop.example.pk");
    expect(info.currency).toBe("PKR");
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

  it("reports the store's configured currency instead of assuming PKR", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "woocommerce_currency", value: "usd" }), { status: 200 }),
      );

    const connector = createStoreConnector(
      "https://shop.example.pk",
      { provider: "woocommerce", credentials: { consumerKey: "ck_123456", consumerSecret: "cs_abcdef" } },
      fetchMock,
    );

    const info = await connector.verifyConnection();
    expect(info.currency).toBe("USD");
  });

  it("publishes multi-variant products as variable products with real variation IDs", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 99 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 501 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 502 }), { status: 200 }));

    const connector = createStoreConnector(
      "https://shop.example.pk",
      { provider: "woocommerce", credentials: { consumerKey: "ck_123456", consumerSecret: "cs_abcdef" } },
      fetchMock,
    );

    const result = await connector.createProduct({
      title: "Two Size Kurta",
      description: null,
      status: "active",
      tags: [],
      imageUrl: null,
      variants: [
        {
          localVariantId: "local-s",
          title: "Small",
          sku: "K-S",
          priceAmountMinor: 250000,
          compareAtAmountMinor: null,
          quantityOnHand: 3,
          trackInventory: true,
        },
        {
          localVariantId: "local-m",
          title: "Medium",
          sku: "K-M",
          priceAmountMinor: 260000,
          compareAtAmountMinor: null,
          quantityOnHand: 5,
          trackInventory: true,
        },
      ],
    });

    expect(result.externalProductId).toBe("99");
    expect(result.variants).toEqual([
      { localVariantId: "local-s", externalVariantId: "501" },
      { localVariantId: "local-m", externalVariantId: "502" },
    ]);
    const parentBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as Record<string, unknown>;
    expect(parentBody.type).toBe("variable");
    const firstVariationCall = fetchMock.mock.calls[1];
    expect(String(firstVariationCall?.[0])).toContain("/products/99/variations");
  });
});
