import type { NormalizedExternalProduct, StoreConnectionInfo, StoreConnector } from "./types.js";

const MOCK_PK_PRODUCTS: NormalizedExternalProduct[] = [
  {
    externalId: "mock-prod-101",
    title: "Emerald Embroidered Lawn 3-Piece",
    description: "Unstitched summer lawn suit with embroidered front and chiffon dupatta.",
    vendor: "Zari House",
    status: "active",
    tags: ["lawn", "summer", "3-piece", "unstitched"],
    categories: ["Women", "Lawn"],
    imageUrl: null,
    variants: [
      {
        externalId: "mock-var-101-std",
        title: "Unstitched Standard",
        sku: "ZH-EM-101",
        priceAmountMinor: 495000,
        compareAtAmountMinor: 560000,
        currency: "PKR",
        quantityOnHand: 18,
        trackInventory: true,
      },
    ],
  },
  {
    externalId: "mock-prod-102",
    title: "Classic Black Cotton Kurta",
    description: "Breathable combed cotton kurta with mandarin collar for men.",
    vendor: "Desi Thread",
    status: "active",
    tags: ["men", "kurta", "black", "cotton"],
    categories: ["Men", "Kurtas"],
    imageUrl: null,
    variants: [
      {
        externalId: "mock-var-102-m",
        title: "Medium",
        sku: "DT-BLK-M",
        priceAmountMinor: 280000,
        compareAtAmountMinor: null,
        currency: "PKR",
        quantityOnHand: 12,
        trackInventory: true,
      },
      {
        externalId: "mock-var-102-l",
        title: "Large",
        sku: "DT-BLK-L",
        priceAmountMinor: 280000,
        compareAtAmountMinor: null,
        currency: "PKR",
        quantityOnHand: 7,
        trackInventory: true,
      },
    ],
  },
  {
    externalId: "mock-prod-103",
    title: "Handmade Peshawari Chappal",
    description: "Full-grain leather Peshawari chappal with cushioned rubber sole.",
    vendor: "Khyber Craft",
    status: "active",
    tags: ["footwear", "chappal", "leather"],
    categories: ["Footwear", "Chappals"],
    imageUrl: null,
    variants: [
      {
        externalId: "mock-var-103-42",
        title: "Size 42",
        sku: "KC-PC-42",
        priceAmountMinor: 420000,
        compareAtAmountMinor: 480000,
        currency: "PKR",
        quantityOnHand: 5,
        trackInventory: true,
      },
      {
        externalId: "mock-var-103-43",
        title: "Size 43",
        sku: "KC-PC-43",
        priceAmountMinor: 420000,
        compareAtAmountMinor: 480000,
        currency: "PKR",
        quantityOnHand: 3,
        trackInventory: true,
      },
    ],
  },
];

export class MockStoreConnector implements StoreConnector {
  readonly provider = "mock" as const;

  async verifyConnection(): Promise<StoreConnectionInfo> {
    return { storeName: "PakCommerce Demo Store", currency: "PKR" };
  }

  async fetchProducts(options?: { limit?: number }): Promise<NormalizedExternalProduct[]> {
    const limit = options?.limit ?? MOCK_PK_PRODUCTS.length;
    return MOCK_PK_PRODUCTS.slice(0, limit).map((product) => ({
      ...product,
      variants: product.variants.map((variant) => ({ ...variant })),
    }));
  }

  async fetchProductById(externalProductId: string): Promise<NormalizedExternalProduct | null> {
    const found = MOCK_PK_PRODUCTS.find((p) => p.externalId === externalProductId);
    if (!found) return null;
    return { ...found, variants: found.variants.map((v) => ({ ...v })) };
  }

  async updateInventory(): Promise<{ externalLocationId?: string | null }> {
    return {};
  }

  async createProduct(input: {
    title: string;
    variants: Array<{ localVariantId: string }>;
  }): Promise<{
    externalProductId: string;
    variants: Array<{ localVariantId: string; externalVariantId: string }>;
  }> {
    const extId = `mock-prod-${Date.now()}`;
    return {
      externalProductId: extId,
      variants: input.variants.map((v, i) => ({
        localVariantId: v.localVariantId,
        externalVariantId: `${extId}-v${i}`,
      })),
    };
  }

  async updateProduct(): Promise<void> {}
}
