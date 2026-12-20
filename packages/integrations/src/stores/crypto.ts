import type { StoreCredentials } from "./types.js";

/** Safe display hint — never reveals the full secret. */
export function buildCredentialHint(payload: StoreCredentials): string {
  if (payload.provider === "shopify") {
    return `••••${payload.credentials.accessToken.slice(-4)}`;
  }
  if (payload.provider === "woocommerce") {
    return `••••${payload.credentials.consumerKey.slice(-4)}`;
  }
  return "demo-fixture";
}
