import type {
  MockCredentials,
  ShopifyCredentials,
  StoreProvider,
  WooCommerceCredentials,
} from "@pakcommerce/shared";

export interface NormalizedExternalVariant {
  externalId: string;
  inventoryItemId?: string | null;
  title: string;
  sku: string | null;
  priceAmountMinor: number;
  compareAtAmountMinor: number | null;
  currency: string;
  quantityOnHand: number | null;
  trackInventory: boolean;
}

export interface NormalizedExternalProduct {
  externalId: string;
  title: string;
  description: string | null;
  vendor: string | null;
  status: "active" | "draft" | "archived";
  tags: string[];
  categories?: string[];
  imageUrl: string | null;
  variants: NormalizedExternalVariant[];
}

export interface StoreConnectionInfo {
  storeName: string;
  currency: string | null;
}

export interface InventoryUpdateInput {
  externalProductId: string;
  externalVariantId: string;
  externalInventoryItemId?: string | null;
  externalLocationId?: string | null;
  quantity: number;
}

export interface InventoryUpdateResult {
  externalLocationId?: string | null;
}

export interface PublishProductVariantInput {
  localVariantId: string;
  title: string;
  sku: string | null;
  priceAmountMinor: number;
  compareAtAmountMinor: number | null;
  quantityOnHand: number | null;
  trackInventory: boolean;
}

export interface PublishProductInput {
  title: string;
  description: string | null;
  status: "active" | "draft" | "archived";
  tags: string[];
  categories?: string[];
  imageUrl: string | null;
  variants: PublishProductVariantInput[];
}

export interface PublishedProductResult {
  externalProductId: string;
  variants: Array<{
    localVariantId: string;
    externalVariantId: string;
    externalInventoryItemId?: string | null;
  }>;
}

export interface UpdateExternalProductInput {
  externalProductId: string;
  title?: string;
  description?: string | null;
  status?: "active" | "draft" | "archived";
  tags?: string[];
  categories?: string[];
  imageUrls?: string[];
  variants?: Array<{
    externalVariantId: string;
    priceAmountMinor?: number;
    sku?: string | null;
  }>;
}

export interface StoreConnector {
  readonly provider: StoreProvider;
  verifyConnection(): Promise<StoreConnectionInfo>;
  fetchProducts(options?: { limit?: number }): Promise<NormalizedExternalProduct[]>;
  fetchProductById?(externalProductId: string): Promise<NormalizedExternalProduct | null>;
  fetchVariants?(externalProductId: string): Promise<NormalizedExternalVariant[]>;
  updateInventory(input: InventoryUpdateInput): Promise<InventoryUpdateResult>;
  createProduct(input: PublishProductInput): Promise<PublishedProductResult>;
  updateProduct(input: UpdateExternalProductInput): Promise<void>;
}

export type StoreCredentials =
  | { provider: "shopify"; credentials: ShopifyCredentials }
  | { provider: "woocommerce"; credentials: WooCommerceCredentials }
  | { provider: "mock"; credentials: MockCredentials };

export class StoreConnectorError extends Error {
  readonly code: "auth_failed" | "unreachable" | "rate_limited" | "invalid_response" | "config_missing";
  readonly status?: number;

  constructor(
    message: string,
    code: StoreConnectorError["code"],
    status?: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "StoreConnectorError";
    this.code = code;
    this.status = status;
  }
}

/** Converts a decimal price string (e.g. "2499.50") to integer minor units (249950). */
export function parsePriceToMinor(value: string | number | null | undefined): number {
  const num = typeof value === "number" ? value : Number(String(value ?? "").replace(/,/g, "").trim());
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100);
}

/** Strips HTML tags cleanly for plain-text product descriptions. */
export function stripHtml(html: string | null | undefined): string | null {
  if (!html) return null;
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return text || null;
}
