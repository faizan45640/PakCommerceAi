import type { ShopifyCredentials } from "@pakcommerce/shared";

import {
  refreshShopifyToken,
  requestShopifyClientCredentialsToken,
  type ShopifyOAuthConfig,
} from "./shopify-oauth.js";
import {
  parsePriceToMinor,
  StoreConnectorError,
  stripHtml,
  type NormalizedExternalProduct,
  type StoreConnectionInfo,
  type StoreConnector,
} from "./types.js";

export interface ShopifyConnectorOptions {
  oauthConfig?: ShopifyOAuthConfig;
  onCredentialsRefreshed?: (next: ShopifyCredentials) => Promise<void>;
  refreshBufferMs?: number;
}

interface ShopifyShopResponse {
  shop?: { name?: string; currency?: string };
}

interface ShopifyProduct {
  id: number | string;
  title?: string;
  body_html?: string | null;
  vendor?: string | null;
  status?: string | null;
  tags?: string | null;
  images?: Array<{ src?: string }>;
  variants?: Array<{
    id: number | string;
    inventory_item_id?: number | string | null;
    title?: string;
    sku?: string | null;
    price?: string;
    compare_at_price?: string | null;
    inventory_quantity?: number | null;
    inventory_management?: string | null;
  }>;
}

interface ShopifyProductsResponse {
  products?: ShopifyProduct[];
}

function mapShopifyStatus(raw: string | null | undefined): "active" | "draft" | "archived" {
  const s = (raw ?? "").toLowerCase();
  if (s === "active") return "active";
  if (s === "archived") return "archived";
  return "draft";
}

function nextLinkUrl(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(",")) {
    const match = part.match(/<([^>]+)>;\s*rel="next"/i);
    if (match?.[1]) return match[1];
  }
  return null;
}

export class ShopifyStoreConnector implements StoreConnector {
  readonly provider = "shopify" as const;
  private readonly storeUrl: string;
  private readonly shopDomain: string;
  private credentials: ShopifyCredentials;
  private readonly fetchImpl: typeof fetch;
  private readonly options: ShopifyConnectorOptions;
  private cachedCurrency = "PKR";

  constructor(
    storeUrl: string,
    credentials: ShopifyCredentials,
    fetchImpl: typeof fetch = fetch,
    options: ShopifyConnectorOptions = {},
  ) {
    this.storeUrl = storeUrl.replace(/\/+$/, "");
    this.shopDomain = this.storeUrl.replace(/^https?:\/\//i, "").replace(/\/.*$/, "").toLowerCase();
    this.credentials = credentials;
    this.fetchImpl = fetchImpl;
    this.options = options;
  }

  private endpoint(path: string): string {
    return `${this.storeUrl}/admin/api/${this.credentials.apiVersion}${path}`;
  }

  private async ensureFreshToken(): Promise<void> {
    const expiresAt = this.credentials.expiresAt;
    if (!expiresAt) return;
    const expiryMs = Date.parse(expiresAt);
    if (!Number.isFinite(expiryMs)) return;

    const bufferMs = this.options.refreshBufferMs ?? 60_000;
    if (Date.now() < expiryMs - bufferMs) return;

    const oauth = this.options.oauthConfig;
    if (!oauth?.clientId || !oauth?.clientSecret) return;

    let refreshed: ShopifyCredentials | null = null;
    if (this.credentials.refreshToken) {
      refreshed = await refreshShopifyToken({
        shop: this.shopDomain,
        clientId: oauth.clientId,
        clientSecret: oauth.clientSecret,
        refreshToken: this.credentials.refreshToken,
        apiVersion: this.credentials.apiVersion,
        fetchImpl: this.fetchImpl,
      });
    } else if (this.credentials.grantType === "client_credentials") {
      refreshed = await requestShopifyClientCredentialsToken({
        shop: this.shopDomain,
        clientId: oauth.clientId,
        clientSecret: oauth.clientSecret,
        apiVersion: this.credentials.apiVersion,
        fetchImpl: this.fetchImpl,
      });
    }

    if (refreshed) {
      this.credentials = refreshed;
      if (this.options.onCredentialsRefreshed) {
        await this.options.onCredentialsRefreshed(refreshed);
      }
    }
  }

  private async request(url: string): Promise<Response> {
    await this.ensureFreshToken();
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        headers: {
          "X-Shopify-Access-Token": this.credentials.accessToken,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw new StoreConnectorError(
        "Could not reach Shopify store.",
        "unreachable",
        undefined,
        { cause: error },
      );
    }

    if (response.status === 401 || response.status === 403) {
      throw new StoreConnectorError("Shopify rejected the access token.", "auth_failed", response.status);
    }
    if (response.status === 429) {
      throw new StoreConnectorError("Shopify rate limit reached. Try again shortly.", "rate_limited", 429);
    }
    if (!response.ok) {
      throw new StoreConnectorError(
        `Shopify request failed (${response.status}).`,
        "invalid_response",
        response.status,
      );
    }
    return response;
  }

  async verifyConnection(): Promise<StoreConnectionInfo> {
    const response = await this.request(this.endpoint("/shop.json"));
    const data = (await response.json()) as ShopifyShopResponse;
    if (!data.shop?.name) {
      throw new StoreConnectorError("Unexpected Shopify shop response.", "invalid_response");
    }
    if (data.shop.currency) {
      this.cachedCurrency = data.shop.currency.toUpperCase();
    }
    return {
      storeName: data.shop.name,
      currency: data.shop.currency?.toUpperCase() ?? null,
    };
  }

  async fetchProducts(options?: { limit?: number }): Promise<NormalizedExternalProduct[]> {
    const maxItems = options?.limit ?? 200;
    const results: NormalizedExternalProduct[] = [];
    let url: string | null = this.endpoint(`/products.json?limit=${Math.min(50, maxItems)}`);

    while (url && results.length < maxItems) {
      const response = await this.request(url);
      const data = (await response.json()) as ShopifyProductsResponse;
      const items = data.products ?? [];

      for (const product of items) {
        if (results.length >= maxItems) break;
        const variants = (product.variants ?? []).map((variant) => {
          const trackInventory = variant.inventory_management === "shopify";
          return {
            externalId: String(variant.id),
            inventoryItemId:
              variant.inventory_item_id != null ? String(variant.inventory_item_id) : null,
            title: variant.title?.trim() || "Default",
            sku: variant.sku?.trim() || null,
            priceAmountMinor: parsePriceToMinor(variant.price),
            compareAtAmountMinor:
              variant.compare_at_price != null ? parsePriceToMinor(variant.compare_at_price) : null,
            currency: this.cachedCurrency,
            quantityOnHand: trackInventory ? Math.max(0, Number(variant.inventory_quantity ?? 0)) : null,
            trackInventory,
          };
        });

        results.push({
          externalId: String(product.id),
          title: product.title?.trim() || `Product ${product.id}`,
          description: stripHtml(product.body_html),
          vendor: product.vendor?.trim() || null,
          status: mapShopifyStatus(product.status),
          tags: (product.tags ?? "")
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean),
          imageUrl: product.images?.[0]?.src ?? null,
          variants,
        });
      }

      url = nextLinkUrl(response.headers.get("link"));
    }

    return results;
  }
}
