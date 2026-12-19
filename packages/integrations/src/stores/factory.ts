import { MockStoreConnector } from "./mock.js";
import { ShopifyStoreConnector, type ShopifyConnectorOptions } from "./shopify.js";
import type { StoreConnector, StoreCredentials } from "./types.js";
import { WooCommerceStoreConnector } from "./woocommerce.js";

export interface CreateStoreConnectorOptions {
  shopify?: ShopifyConnectorOptions;
}

export function createStoreConnector(
  storeUrl: string,
  payload: StoreCredentials,
  fetchImpl: typeof fetch = fetch,
  options: CreateStoreConnectorOptions = {},
): StoreConnector {
  switch (payload.provider) {
    case "shopify":
      return new ShopifyStoreConnector(storeUrl, payload.credentials, fetchImpl, options.shopify);
    case "woocommerce":
      return new WooCommerceStoreConnector(storeUrl, payload.credentials, fetchImpl);
    case "mock":
      return new MockStoreConnector();
  }
}
