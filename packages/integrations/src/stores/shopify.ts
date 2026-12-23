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
  type InventoryUpdateInput,
  type InventoryUpdateResult,
  type NormalizedExternalProduct,
  type PublishedProductResult,
  type PublishProductInput,
  type StoreConnectionInfo,
  type StoreConnector,
  type UpdateExternalProductInput,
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
  product_type?: string | null;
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
          categories: product.product_type?.trim() ? [product.product_type.trim()] : [],
          imageUrl: product.images?.[0]?.src ?? null,
          variants,
        });
      }

      url = nextLinkUrl(response.headers.get("link"));
    }

    return results;
  }

  private normalizeShopifyProduct(product: ShopifyProduct): NormalizedExternalProduct {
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

    return {
      externalId: String(product.id),
      title: product.title?.trim() || `Product ${product.id}`,
      description: stripHtml(product.body_html),
      vendor: product.vendor?.trim() || null,
      status: mapShopifyStatus(product.status),
      tags: (product.tags ?? "")
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
      categories: product.product_type?.trim() ? [product.product_type.trim()] : [],
      imageUrl: product.images?.[0]?.src ?? null,
      variants,
    };
  }

  async fetchProductById(externalProductId: string): Promise<NormalizedExternalProduct | null> {
    try {
      const response = await this.request(
        this.endpoint(`/products/${encodeURIComponent(externalProductId)}.json`),
      );
      const data = (await response.json()) as { product?: ShopifyProduct };
      if (!data.product) return null;
      return this.normalizeShopifyProduct(data.product);
    } catch (error) {
      if (error instanceof StoreConnectorError && error.status === 404) return null;
      throw error;
    }
  }

  private async requestJson(url: string, init: RequestInit): Promise<Response> {
    await this.ensureFreshToken();
    const response = await this.fetchImpl(url, {
      ...init,
      headers: {
        "X-Shopify-Access-Token": this.credentials.accessToken,
        "Content-Type": "application/json",
        Accept: "application/json",
        ...init.headers,
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 401 || response.status === 403) {
      throw new StoreConnectorError("Shopify rejected the access token.", "auth_failed", response.status);
    }
    if (response.status === 429) {
      throw new StoreConnectorError("Shopify rate limit hit. Please try again shortly.", "rate_limited", 429);
    }
    if (!response.ok) {
      let detail = "";
      try {
        const text = await response.text();
        if (text) {
          try {
            const parsed = JSON.parse(text) as { errors?: unknown };
            if (typeof parsed.errors === "string") {
              detail = parsed.errors;
            } else if (parsed.errors && typeof parsed.errors === "object") {
              detail = JSON.stringify(parsed.errors);
            } else {
              detail = text.slice(0, 200);
            }
          } catch {
            detail = text.slice(0, 200);
          }
        }
      } catch {
        // ignore body read failures
      }
      throw new StoreConnectorError(
        `Shopify request failed (${response.status})${detail ? `: ${detail}` : "."}`,
        "invalid_response",
        response.status,
      );
    }
    return response;
  }

  async updateInventory(input: InventoryUpdateInput): Promise<InventoryUpdateResult> {
    if (!input.externalInventoryItemId) {
      throw new StoreConnectorError(
        "Missing Shopify inventory item ID — click Import products on the store first.",
        "invalid_response",
      );
    }

    let locationId = input.externalLocationId ?? null;
    if (!locationId) {
      const locRes = await this.request(this.endpoint("/locations.json?limit=1"));
      const locData = (await locRes.json()) as { locations?: Array<{ id: number | string }> };
      const first = locData.locations?.[0]?.id;
      if (first === undefined) {
        throw new StoreConnectorError("No Shopify location found for inventory sync.", "invalid_response");
      }
      locationId = String(first);
    }

    const numericLocationId = Number(locationId) || locationId;
    const numericInventoryItemId =
      Number(input.externalInventoryItemId) || input.externalInventoryItemId;
    const available = Math.max(0, Math.round(input.quantity));

    const sendSetLevel = () =>
      this.requestJson(this.endpoint("/inventory_levels/set.json"), {
        method: "POST",
        body: JSON.stringify({
          location_id: numericLocationId,
          inventory_item_id: numericInventoryItemId,
          available,
        }),
      });

    try {
      await sendSetLevel();
    } catch (error) {
      // Shopify returns 422 when the inventory item isn't tracked yet (common
      // after importing an untracked product and enabling tracking in PakCommerce).
      if (error instanceof StoreConnectorError && error.status === 422) {
        await this.requestJson(
          this.endpoint(`/inventory_items/${encodeURIComponent(input.externalInventoryItemId)}.json`),
          {
            method: "PUT",
            body: JSON.stringify({
              inventory_item: {
                id: numericInventoryItemId,
                tracked: true,
              },
            }),
          },
        );
        await sendSetLevel();
      } else {
        throw error;
      }
    }

    return { externalLocationId: locationId };
  }

  async createProduct(input: PublishProductInput): Promise<PublishedProductResult> {
    const body = {
      product: {
        title: input.title,
        body_html: input.description ?? "",
        status: input.status,
        tags: input.tags.join(", "),
        ...(input.categories && input.categories.length > 0
          ? { product_type: input.categories[0] }
          : {}),
        ...(input.imageUrl ? { images: [{ src: input.imageUrl }] } : {}),
        variants: input.variants.map((v) => ({
          option1: v.title || "Default Title",
          sku: v.sku ?? undefined,
          price: (v.priceAmountMinor / 100).toFixed(2),
          ...(v.compareAtAmountMinor !== null
            ? { compare_at_price: (v.compareAtAmountMinor / 100).toFixed(2) }
            : {}),
          inventory_management: v.trackInventory ? "shopify" : null,
          ...(v.trackInventory && v.quantityOnHand !== null
            ? { inventory_quantity: Math.max(0, Math.round(v.quantityOnHand)) }
            : {}),
        })),
      },
    };

    const res = await this.requestJson(this.endpoint("/products.json"), {
      method: "POST",
      body: JSON.stringify(body),
    });
    const data = (await res.json()) as {
      product?: {
        id: number | string;
        variants?: Array<{ id: number | string; inventory_item_id?: number | string | null }>;
      };
    };
    if (!data.product?.id) {
      throw new StoreConnectorError("Unexpected response from Shopify creating product.", "invalid_response");
    }

    const extVariants = data.product.variants ?? [];
    return {
      externalProductId: String(data.product.id),
      variants: input.variants.map((local, idx) => ({
        localVariantId: local.localVariantId,
        externalVariantId: String(extVariants[idx]?.id ?? data.product!.id),
        externalInventoryItemId:
          extVariants[idx]?.inventory_item_id != null
            ? String(extVariants[idx]!.inventory_item_id)
            : null,
      })),
    };
  }

  async updateProduct(input: UpdateExternalProductInput): Promise<void> {
    const patch: Record<string, unknown> = { id: Number(input.externalProductId) || input.externalProductId };
    if (input.title !== undefined) patch.title = input.title;
    if (input.description !== undefined) patch.body_html = input.description ?? "";
    if (input.status !== undefined) patch.status = input.status;
    if (input.tags !== undefined) patch.tags = input.tags.join(", ");
    if (input.categories !== undefined) patch.product_type = input.categories[0] ?? "";
    if (input.imageUrls !== undefined) {
      patch.images = input.imageUrls.map((src) => ({ src }));
    }
    if (input.variants && input.variants.length > 0) {
      patch.variants = input.variants.map((v) => ({
        id: Number(v.externalVariantId) || v.externalVariantId,
        ...(v.priceAmountMinor !== undefined ? { price: (v.priceAmountMinor / 100).toFixed(2) } : {}),
        ...(v.sku !== undefined ? { sku: v.sku ?? "" } : {}),
      }));
    }

    try {
      await this.requestJson(
        this.endpoint(`/products/${encodeURIComponent(input.externalProductId)}.json`),
        { method: "PUT", body: JSON.stringify({ product: patch }) },
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const staleMatch = msg.match(
        /do not exist or do not belong to the product:\s*\[([^\]]+)\]/i,
      );
      if (staleMatch && Array.isArray(patch.variants)) {
        const staleIds = new Set(
          staleMatch[1]!
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        );
        const validVariants = (patch.variants as Array<{ id: string | number }>).filter(
          (v) => !staleIds.has(String(v.id)),
        );
        if (validVariants.length > 0) {
          patch.variants = validVariants;
        } else {
          delete patch.variants;
        }
        await this.requestJson(
          this.endpoint(`/products/${encodeURIComponent(input.externalProductId)}.json`),
          { method: "PUT", body: JSON.stringify({ product: patch }) },
        );
        return;
      }
      throw error;
    }
  }
}
