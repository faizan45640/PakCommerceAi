import type { WooCommerceCredentials } from "@pakcommerce/shared";

import {
  parsePriceToMinor,
  StoreConnectorError,
  stripHtml,
  type InventoryUpdateInput,
  type InventoryUpdateResult,
  type NormalizedExternalProduct,
  type NormalizedExternalVariant,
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
  categories?: Array<{ id?: number; name?: string; slug?: string }>;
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
  private currency: string | null = null;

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

  private async requestJson<T>(
    method: "POST" | "PUT",
    path: string,
    body: unknown,
    action: string,
  ): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.endpoint(path), {
        method,
        headers: {
          Authorization: this.authHeader,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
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
        `WooCommerce rejected the ${action} (check Write permission).`,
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
        `WooCommerce ${action} failed (${response.status}).`,
        "invalid_response",
        response.status,
      );
    }
    return this.parseJsonSafe<T>(response);
  }

  private async parseJsonSafe<T>(response: Response): Promise<T> {
    const text = await response.text();
    const trimmed = text.trim();
    if (trimmed.startsWith("<!DOCTYPE") || trimmed.startsWith("<html") || trimmed.startsWith("<")) {
      throw new StoreConnectorError(
        "WooCommerce returned a web page instead of JSON. Check that the store is online and its REST API is enabled.",
        "invalid_response",
        response.status,
      );
    }
    try {
      return JSON.parse(text) as T;
    } catch (error) {
      throw new StoreConnectorError(
        "WooCommerce returned an unreadable response. Check that the store is online.",
        "invalid_response",
        response.status,
        { cause: error },
      );
    }
  }

  /** Reads the store currency from WooCommerce settings; never assumes PKR. */
  private async fetchCurrency(): Promise<string> {
    const response = await this.request(
      this.endpoint("/settings/general/woocommerce_currency"),
    );
    const data = await this.parseJsonSafe<{ value?: unknown }>(response);
    const currency = typeof data.value === "string" ? data.value.trim().toUpperCase() : "";
    if (!currency) {
      throw new StoreConnectorError(
        "WooCommerce did not report a store currency.",
        "invalid_response",
      );
    }
    this.currency = currency;
    return currency;
  }

  private async resolveCurrency(): Promise<string> {
    if (this.currency) return this.currency;
    return this.fetchCurrency();
  }

  async verifyConnection(): Promise<StoreConnectionInfo> {
    // Use a lightweight products read so read-only REST keys pass without system_status privilege.
    await this.request(this.endpoint("/products?per_page=1"));
    const currency = await this.fetchCurrency();
    const host = new URL(this.storeUrl).hostname;
    return { storeName: host, currency };
  }

  async fetchProducts(options?: { limit?: number }): Promise<NormalizedExternalProduct[]> {
    const maxItems = options?.limit ?? 200;
    const perPage = Math.min(50, maxItems);
    const currency = await this.resolveCurrency();
    const results: NormalizedExternalProduct[] = [];
    let page = 1;

    while (results.length < maxItems) {
      const response = await this.request(this.endpoint(`/products?per_page=${perPage}&page=${page}`));
      const items = (await response.json()) as WooProduct[];
      if (!Array.isArray(items) || items.length === 0) break;

      for (const product of items) {
        if (results.length >= maxItems) break;
        const variants = await this.resolveVariants(product, currency);

        results.push({
          externalId: String(product.id),
          title: product.name?.trim() || `Product ${product.id}`,
          description: stripHtml(product.short_description || product.description),
          vendor: null,
          status: mapWooStatus(product.status),
          tags: (product.tags ?? [])
            .map((t) => t.name?.trim() ?? "")
            .filter(Boolean),
          categories: (product.categories ?? [])
            .map((c) => c.name?.trim() ?? "")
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

  async fetchProductById(externalProductId: string): Promise<NormalizedExternalProduct | null> {
    try {
      const currency = await this.resolveCurrency();
      const response = await this.request(
        this.endpoint(`/products/${encodeURIComponent(externalProductId)}`),
      );
      const product = await this.parseJsonSafe<WooProduct>(response);
      if (!product || product.id === undefined) return null;
      const variants = await this.resolveVariants(product, currency);
      return {
        externalId: String(product.id),
        title: product.name?.trim() || `Product ${product.id}`,
        description: stripHtml(product.short_description || product.description),
        vendor: null,
        status: mapWooStatus(product.status),
        tags: (product.tags ?? [])
          .map((t) => t.name?.trim() ?? "")
          .filter(Boolean),
        categories: (product.categories ?? [])
          .map((c) => c.name?.trim() ?? "")
          .filter(Boolean),
        imageUrl: product.images?.[0]?.src ?? null,
        variants,
      };
    } catch (error) {
      if (error instanceof StoreConnectorError && error.status === 404) return null;
      throw error;
    }
  }

  private normalizeVariations(
    variations: WooVariation[],
    currency: string,
  ): NormalizedExternalVariant[] {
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
        currency,
        quantityOnHand: trackInventory ? Math.max(0, Number(v.stock_quantity ?? 0)) : null,
        trackInventory,
      };
    });
  }

  /** Fetches a variable product's variations for webhook-driven stock updates. */
  async fetchVariants(externalProductId: string): Promise<NormalizedExternalVariant[]> {
    const currency = await this.resolveCurrency();
    const response = await this.request(
      this.endpoint(`/products/${encodeURIComponent(externalProductId)}/variations?per_page=50`),
    );
    const variations = (await response.json()) as WooVariation[];
    return Array.isArray(variations)
      ? this.normalizeVariations(variations, currency)
      : [];
  }

  private async resolveVariants(
    product: WooProduct,
    currency: string,
  ): Promise<NormalizedExternalVariant[]> {
    if (product.type === "variable") {
      try {
        const res = await this.request(this.endpoint(`/products/${product.id}/variations?per_page=50`));
        const variations = (await res.json()) as WooVariation[];
        if (Array.isArray(variations) && variations.length > 0) {
          return this.normalizeVariations(variations, currency);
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
        currency,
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

    await this.requestJson(
      "PUT",
      path,
      {
        manage_stock: true,
        stock_quantity: Math.max(0, Math.round(input.quantity)),
      },
      "inventory update",
    );
    return {};
  }

  private wcStatus(status: PublishProductInput["status"]): string {
    return status === "active" ? "publish" : status === "archived" ? "trash" : "draft";
  }

  private async resolveCategoryIds(names: string[] | undefined): Promise<Array<{ id: number }> | undefined> {
    if (!names) return undefined;
    const cleaned = [...new Set(names.map((n) => n.trim()).filter(Boolean))];
    if (cleaned.length === 0) return [];

    try {
      const res = await this.request(this.endpoint("/products/categories?per_page=100"));
      const existing = (await res.json()) as Array<{ id: number; name?: string; slug?: string }>;
      const byName = new Map<string, number>();
      for (const cat of Array.isArray(existing) ? existing : []) {
        if (cat.name) byName.set(cat.name.trim().toLowerCase(), cat.id);
      }

      const ids: Array<{ id: number }> = [];
      for (const name of cleaned) {
        const key = name.toLowerCase();
        const found = byName.get(key);
        if (found) {
          ids.push({ id: found });
          continue;
        }
        try {
          const created = await this.requestJson<{ id?: number }>(
            "POST",
            "/products/categories",
            { name },
            "category create",
          );
          if (created.id) {
            byName.set(key, created.id);
            ids.push({ id: created.id });
          }
        } catch {
          // Ignore individual category creation failures (e.g. duplicate slug or restricted role).
        }
      }
      return ids;
    } catch {
      return undefined;
    }
  }

  async createProduct(input: PublishProductInput): Promise<PublishedProductResult> {
    const wcStatus = this.wcStatus(input.status);
    const wooCategories = await this.resolveCategoryIds(input.categories);
    const shared = {
      name: input.title,
      status: wcStatus,
      description: input.description ?? "",
      ...(input.imageUrl ? { images: [{ src: input.imageUrl }] } : {}),
      ...(input.tags.length > 0 ? { tags: input.tags.map((name) => ({ name })) } : {}),
      ...(wooCategories && wooCategories.length > 0 ? { categories: wooCategories } : {}),
    };

    if (input.variants.length > 1) {
      const labels = input.variants.map((v, index) => v.title.trim() || `Option ${index + 1}`);
      const parent = await this.requestJson<{ id?: number }>(
        "POST",
        "/products",
        {
          ...shared,
          type: "variable",
          attributes: [
            {
              name: "Option",
              position: 0,
              visible: true,
              variation: true,
              options: Array.from(new Set(labels)),
            },
          ],
        },
        "product publish",
      );
      if (!parent.id) {
        throw new StoreConnectorError("Unexpected WooCommerce publish response.", "invalid_response");
      }

      const published: PublishedProductResult["variants"] = [];
      try {
        for (let index = 0; index < input.variants.length; index += 1) {
          const variant = input.variants[index]!;
          const variation = await this.requestJson<{ id?: number }>(
            "POST",
            `/products/${parent.id}/variations`,
            {
              regular_price: (variant.priceAmountMinor / 100).toFixed(2),
              sku: variant.sku ?? undefined,
              manage_stock: variant.trackInventory,
              ...(variant.trackInventory && variant.quantityOnHand !== null
                ? { stock_quantity: Math.max(0, Math.round(variant.quantityOnHand)) }
                : {}),
              attributes: [{ name: "Option", option: labels[index] }],
            },
            "variation publish",
          );
          if (!variation.id) {
            throw new StoreConnectorError(
              "Unexpected WooCommerce variation publish response.",
              "invalid_response",
            );
          }
          published.push({
            localVariantId: variant.localVariantId,
            externalVariantId: String(variation.id),
          });
        }
      } catch (error) {
        await this.fetchImpl(this.endpoint(`/products/${parent.id}?force=true`), {
          method: "DELETE",
          headers: { Authorization: this.authHeader },
          signal: AbortSignal.timeout(10_000),
        }).catch(() => undefined);
        throw error;
      }

      return { externalProductId: String(parent.id), variants: published };
    }

    const first = input.variants[0];
    const body: Record<string, unknown> = {
      ...shared,
      type: "simple",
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

    const data = await this.requestJson<{ id?: number }>(
      "POST",
      "/products",
      body,
      "product publish",
    );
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
    if (input.status !== undefined) patch.status = this.wcStatus(input.status);
    if (input.tags !== undefined) patch.tags = input.tags.map((name) => ({ name }));
    if (input.categories !== undefined) {
      const wooCategories = await this.resolveCategoryIds(input.categories);
      if (wooCategories !== undefined) patch.categories = wooCategories;
    }
    if (input.imageUrls !== undefined) {
      patch.images = input.imageUrls.map((src) => ({ src }));
    }

    for (const variant of input.variants ?? []) {
      const isVariation = variant.externalVariantId !== input.externalProductId;
      if (isVariation) {
        const variationPatch: Record<string, unknown> = {};
        if (variant.priceAmountMinor !== undefined) {
          variationPatch.regular_price = (variant.priceAmountMinor / 100).toFixed(2);
        }
        if (variant.sku !== undefined) variationPatch.sku = variant.sku ?? "";
        if (Object.keys(variationPatch).length > 0) {
          await this.requestJson(
            "PUT",
            `/products/${encodeURIComponent(input.externalProductId)}/variations/${encodeURIComponent(variant.externalVariantId)}`,
            variationPatch,
            "variation update",
          );
        }
      } else {
        if (variant.priceAmountMinor !== undefined) {
          patch.regular_price = (variant.priceAmountMinor / 100).toFixed(2);
        }
        if (variant.sku !== undefined) patch.sku = variant.sku ?? "";
      }
    }

    if (Object.keys(patch).length > 0) {
      await this.requestJson(
        "PUT",
        `/products/${encodeURIComponent(input.externalProductId)}`,
        patch,
        "product update",
      );
    }
  }
}
