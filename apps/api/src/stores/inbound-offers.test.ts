import { describe, expect, it } from "vitest";

import {
  normalizeShopifyProductPayload,
  normalizeWooCommerceProductPayload,
} from "./inbound-offers.js";

describe("normalizeShopifyProductPayload", () => {
  it("maps a Shopify products webhook into a normalized product", () => {
    const product = normalizeShopifyProductPayload({
      id: 101,
      title: "Lawn Kurta",
      body_html: "<p>Soft cotton</p>",
      status: "active",
      tags: "lawn, summer",
      vendor: "Demo",
      variants: [
        {
          id: 201,
          title: "Default Title",
          sku: "LK-01",
          price: "2500.00",
          inventory_management: "shopify",
          inventory_quantity: 12,
          inventory_item_id: 901,
        },
      ],
      images: [{ src: "https://cdn.example/kurta.jpg" }],
    });

    expect(product).toMatchObject({
      externalId: "101",
      title: "Lawn Kurta",
      description: "Soft cotton",
      status: "active",
      imageUrl: "https://cdn.example/kurta.jpg",
      variants: [
        {
          externalId: "201",
          sku: "LK-01",
          priceAmountMinor: 250_000,
          quantityOnHand: 12,
          trackInventory: true,
        },
      ],
    });
  });

  it("returns null when there are no variants", () => {
    expect(normalizeShopifyProductPayload({ id: 1, title: "Empty", variants: [] })).toBeNull();
  });
});

describe("normalizeWooCommerceProductPayload", () => {
  it("maps a simple Woo product webhook", () => {
    const product = normalizeWooCommerceProductPayload({
      id: 55,
      name: "kite blue",
      status: "publish",
      type: "simple",
      sku: "",
      price: "2000",
      manage_stock: true,
      stock_quantity: 4,
      images: [{ src: "https://cdn.example/kite.jpg" }],
    });

    expect(product).toMatchObject({
      externalId: "55",
      title: "kite blue",
      status: "active",
      variants: [
        {
          externalId: "55",
          priceAmountMinor: 200_000,
          quantityOnHand: 4,
          trackInventory: true,
        },
      ],
    });
  });

  it("queues variable products with empty variants for accept-time fetch", () => {
    const product = normalizeWooCommerceProductPayload({
      id: 77,
      name: "Variable Shirt",
      status: "publish",
      type: "variable",
    });
    expect(product?.variants).toEqual([]);
    expect(product?.title).toBe("Variable Shirt");
  });
});
