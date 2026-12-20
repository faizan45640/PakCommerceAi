import type { WooCommerceCredentials } from "@pakcommerce/shared";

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

interface WooProduct {
  id: number;
  name?: string;
  description?: string;
  short_description?: string;
  status?: string;
  type?: string;
  sku?: string;
  price?: string;
  regular_price?: string;
  sale_price?: string;
  manage_stock?: boolean;
  stock_quantity?: number | null;
  tags?: Array<{ name?: string }>;
  images?: Array<{ src?: string }>;
}

interface WooVariation {
  id: number;
  sku?: string;
  price?: string;
  regular_price?: string;
  manage_stock?: boolean;
  stock_quantity?: number | null;
  attributes?: Array<{ option?: string }>;
}

function mapWooStatus(raw: string | undefined): "active" | "draft" | "archived" {
  const s = (raw ?? "").toLowerCase();
  if (s === "publish") return "active";
  if (s === "trash") return "archived";
  return "draft";
}

export class WooCommerceStoreConnector implements StoreConnector {
  readonly provider = "woocommerce" as const;
  private readonly storeUrl: string;
  private readonly authHeader: string;
  private readonly fetchImpl: typeof fetch;

  constructor(storeUrl: string, credentials: WooCommerceCredentials, fetchImpl: typeof fetch = fetch) {
    this.storeUrl = storeUrl.replace(/\/+$/, "");
    const raw = `${credentials.consumerKey}:${credentials.consumerSecret}`;
    this.authHeader = `Basic ${Buffer.from(raw, "utf8").toString("base64")}`;
    this.fetchImpl = fetchImpl;
  }

  private endpoint(path: string): string {
    return `${this.storeUrl}/wp-json/wc/v3${path}`;
  }

  private async request(url: string): Promise<Response> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        headers: {
          Authorization: this.authHeader,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw new StoreConnectorError(
        "Could not reach WooCommerce store.",
        "unreachable",
        undefined,
        { cause: error },
      );
    }

    if (response.status === 401 || response.status === 403) {
      throw new StoreConnectorError(
        "WooCommerce rejected the consumer key/secret.",
        "auth_failed",
        response.status,
      );
    }
    if (response.status === 429) {
      throw new StoreConnectorError(
        "WooCommerce rate limit reached. Try again shortly.",
        "rate_limited",
        429,
      );
    }
    if (!response.ok) {
      throw new StoreConnectorError(
        `WooCommerce request failed (${response.status}).`,
        "invalid_response",
        response.status,
      );
    }
    return response;
  }

  async verifyConnection(): Promise<StoreConnectionInfo> {
    // Use a lightweight products read so read-only REST keys pass without system_status privilege.
    await this.request(this.endpoint("/products?per_page=1"));
    const host = new URL(this.storeUrl).hostname;
    return { storeName: host, currency: "PKR" };
  }

  async fetchProducts(options?: { limit?: number }): Promise<NormalizedExternalProduct[]> {
    const maxItems = options?.limit ?? 200;
    const perPage = Math.min(50, maxItems);
    const results: NormalizedExternalProduct[] = [];
    let page = 1;

    while (results.length < maxItems) {
      const response = await this.request(this.endpoint(`/products?per_page=${perPage}&page=${page}`));
      const items = (await response.json()) as WooProduct[];
      if (!Array.isArray(items) || items.length === 0) break;

      for (const product of items) {
        if (results.length >= maxItems) break;
        const variants = await this.resolveVariants(product);

        results.push({
          externalId: String(product.id),
          title: product.name?.trim() || `Product ${product.id}`,
          description: stripHtml(product.short_description || product.description),
          vendor: null,
          status: mapWooStatus(product.status),
          tags: (product.tags ?? [])
            .map((t) => t.name?.trim() ?? "")
            .filter(Boolean),
          imageUrl: product.images?.[0]?.src ?? null,
          variants,
        });
      }

      if (items.length < perPage) break;
      page += 1;
    }

    return results;
  }

  private async resolveVariants(product: WooProduct) {
    if (product.type === "variable") {
      try {
        const res = await this.request(this.endpoint(`/products/${product.id}/variations?per_page=50`));
        const variations = (await res.json()) as WooVariation[];
        if (Array.isArray(variations) && variations.length > 0) {
          return variations.map((v) => {
            const label =
              (v.attributes ?? [])
                .map((a) => a.option?.trim())
                .filter(Boolean)
                .join(" / ") || `Variant ${v.id}`;
            const trackInventory = Boolean(v.manage_stock);
            return {
              externalId: String(v.id),
              title: label,
              sku: v.sku?.trim() || null,
              priceAmountMinor: parsePriceToMinor(v.price || v.regular_price),
              compareAtAmountMinor:
                v.regular_price && v.price && v.regular_price !== v.price
                  ? parsePriceToMinor(v.regular_price)
                  : null,
              currency: "PKR",
              quantityOnHand: trackInventory ? Math.max(0, Number(v.stock_quantity ?? 0)) : null,
              trackInventory,
            };
          });
        }
      } catch {
        // Fall through to simple default variant if variations cannot be read.
      }
    }

    const trackInventory = Boolean(product.manage_stock);
    return [
      {
        externalId: String(product.id),
        title: "Default",
        sku: product.sku?.trim() || null,
        priceAmountMinor: parsePriceToMinor(product.price || product.regular_price),
        compareAtAmountMinor:
          product.regular_price && product.sale_price
            ? parsePriceToMinor(product.regular_price)
            : null,
        currency: "PKR",
        quantityOnHand: trackInventory ? Math.max(0, Number(product.stock_quantity ?? 0)) : null,
        trackInventory,
      },
    ];
  }

  async updateInventory(input: InventoryUpdateInput): Promise<InventoryUpdateResult> {
    const isVariation =
      Boolean(input.externalVariantId) && input.externalVariantId !== input.externalProductId;
    const path = isVariation
      ? `/products/${encodeURIComponent(input.externalProductId)}/variations/${encodeURIComponent(input.externalVariantId)}`
      : `/products/${encodeURIComponent(input.externalProductId)}`;

    const response = await this.fetchImpl(this.endpoint(path), {
      method: "PUT",
      headers: {
        Authorization: this.authHeader,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        manage_stock: true,
        stock_quantity: Math.max(0, Math.round(input.quantity)),
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (response.status === 401 || response.status === 403) {
      throw new StoreConnectorError(
        "WooCommerce rejected the inventory update (check Write permission).",
        "auth_failed",
        response.status,
      );
    }
    if (!response.ok) {
      throw new StoreConnectorError(
        `WooCommerce inventory update failed (${response.status}).`,
        "invalid_response",
        response.status,
      );
    }
    return {};
  }

  async createProduct(input: PublishProductInput): Promise<PublishedProductResult> {
    const first = input.variants[0];
    const wcStatus =
      input.status === "active" ? "publish" : input.status === "archived" ? "trash" : "draft";
    const body: Record<string, unknown> = {
      name: input.title,
      type: input.variants.length > 1 ? "variable" : "simple",
      status: wcStatus,
      description: input.description ?? "",
      ...(input.imageUrl ? { images: [{ src: input.imageUrl }] } : {}),
      ...(input.tags.length > 0 ? { tags: input.tags.map((name) => ({ name })) } : {}),
      ...(first
        ? {
            regular_price: (first.priceAmountMinor / 100).toFixed(2),
            sku: first.sku ?? undefined,
            manage_stock: first.trackInventory,
            ...(first.trackInventory && first.quantityOnHand !== null
              ? { stock_quantity: Math.max(0, Math.round(first.quantityOnHand)) }
              : {}),
          }
        : {}),
    };

    const res = await this.fetchImpl(this.endpoint("/products"), {
      method: "POST",
      headers: {
        Authorization: this.authHeader,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      throw new StoreConnectorError(
        `WooCommerce product publish failed (${res.status}).`,
        res.status === 401 || res.status === 403 ? "auth_failed" : "invalid_response",
        res.status,
      );
    }

    const data = (await res.json()) as { id?: number };
    if (!data.id) {
      throw new StoreConnectorError("Unexpected WooCommerce publish response.", "invalid_response");
    }

    return {
      externalProductId: String(data.id),
      variants: input.variants.map((v) => ({
        localVariantId: v.localVariantId,
        externalVariantId: String(data.id),
      })),
    };
  }

  async updateProduct(input: UpdateExternalProductInput): Promise<void> {
    const patch: Record<string, unknown> = {};
    if (input.title !== undefined) patch.name = input.title;
    if (input.description !== undefined) patch.description = input.description ?? "";
    if (input.status !== undefined) {
      patch.status =
        input.status === "active" ? "publish" : input.status === "archived" ? "trash" : "draft";
    }
    const firstVar = input.variants?.[0];
    if (firstVar?.priceAmountMinor !== undefined) {
      patch.regular_price = (firstVar.priceAmountMinor / 100).toFixed(2);
    }
    if (firstVar?.sku !== undefined) {
      patch.sku = firstVar.sku ?? "";
    }

    const res = await this.fetchImpl(
      this.endpoint(`/products/${encodeURIComponent(input.externalProductId)}`),
      {
        method: "PUT",
        headers: {
          Authorization: this.authHeader,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(patch),
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!res.ok) {
      throw new StoreConnectorError(
        `WooCommerce product update failed (${res.status}).`,
        res.status === 401 || res.status === 403 ? "auth_failed" : "invalid_response",
        res.status,
      );
    }
  }
}
