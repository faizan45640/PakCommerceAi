import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

import {
  buildShopifyAuthorizeUrl,
  exchangeShopifyCodeForToken,
  normalizeShopifyShopDomain,
  registerShopifyWebhooks,
  requestShopifyClientCredentialsToken,
  ShopifyStoreConnector,
  verifyShopifyOAuthHmac,
  verifyShopifyWebhookHmac,
} from "./index.js";

describe("normalizeShopifyShopDomain", () => {
  it("normalizes https URLs and uppercase hostnames", () => {
    expect(normalizeShopifyShopDomain("https://My-Store.myshopify.com/admin")).toBe(
      "my-store.myshopify.com",
    );
  });

  it("rejects non-myshopify domains", () => {
    expect(() => normalizeShopifyShopDomain("evil.example.com")).toThrow(/myshopify\.com/);
    expect(() => normalizeShopifyShopDomain("store.myshopify.com.evil.com")).toThrow(/myshopify\.com/);
  });
});

describe("verifyShopifyOAuthHmac", () => {
  const secret = "shpss_test_secret_12345";

  it("accepts a valid sorted-query HMAC signature", () => {
    const message = "code=abc&shop=demo.myshopify.com&state=xyz&timestamp=1700000000";
    const hmac = createHmac("sha256", secret).update(message).digest("hex");

    expect(
      verifyShopifyOAuthHmac(
        {
          state: "xyz",
          shop: "demo.myshopify.com",
          code: "abc",
          timestamp: "1700000000",
          hmac,
        },
        secret,
      ),
    ).toBe(true);
  });

  it("rejects tampered query parameters or wrong secret", () => {
    const message = "code=abc&shop=demo.myshopify.com&state=xyz";
    const hmac = createHmac("sha256", secret).update(message).digest("hex");

    expect(
      verifyShopifyOAuthHmac({ code: "tampered", shop: "demo.myshopify.com", state: "xyz", hmac }, secret),
    ).toBe(false);
    expect(
      verifyShopifyOAuthHmac({ code: "abc", shop: "demo.myshopify.com", state: "xyz", hmac }, "wrong"),
    ).toBe(false);
  });
});

describe("verifyShopifyWebhookHmac", () => {
  const secret = "shpss_webhook_secret";

  it("verifies base64 HMAC over exact raw bytes", () => {
    const raw = Buffer.from('{"id":123,"title":"Lawn Suit"}', "utf8");
    const sig = createHmac("sha256", secret).update(raw).digest("base64");

    expect(verifyShopifyWebhookHmac(raw, sig, secret)).toBe(true);
    expect(verifyShopifyWebhookHmac(Buffer.from('{"id":124}', "utf8"), sig, secret)).toBe(false);
    expect(verifyShopifyWebhookHmac(raw, undefined, secret)).toBe(false);
  });
});

describe("Shopify OAuth token helpers", () => {
  it("builds a valid authorize URL", () => {
    const url = buildShopifyAuthorizeUrl({
      shop: "demo.myshopify.com",
      clientId: "cid_123",
      redirectUri: "https://api.example.com/api/v1/stores/shopify/callback",
      state: "nonce_abc",
    });
    expect(url).toContain("https://admin.shopify.com/store/demo/oauth/authorize?");
    expect(url).toContain("client_id=cid_123");
    expect(url).toContain("state=nonce_abc");
  });

  it("exchanges code and stores expiring token metadata", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          access_token: "shpat_expiring_123",
          refresh_token: "shprt_refresh_456",
          expires_in: 3600,
          scope: "read_products,read_inventory",
        }),
        { status: 200 },
      ),
    );

    const creds = await exchangeShopifyCodeForToken({
      shop: "demo.myshopify.com",
      clientId: "cid",
      clientSecret: "csec",
      code: "auth_code",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(creds.accessToken).toBe("shpat_expiring_123");
    expect(creds.refreshToken).toBe("shprt_refresh_456");
    expect(creds.grantType).toBe("oauth");
    expect(creds.expiresAt).toBeTruthy();
  });

  it("refreshes expiring token automatically before calling Shopify Admin API", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: "shpat_new_999999",
            refresh_token: "shprt_new_888888",
            expires_in: 3600,
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ shop: { name: "Lahore Boutique", currency: "PKR" } }), {
          status: 200,
        }),
      );

    const onRefreshed = vi.fn().mockResolvedValue(undefined);
    const connector = new ShopifyStoreConnector(
      "https://demo.myshopify.com",
      {
        accessToken: "shpat_old_111111",
        apiVersion: "2026-01",
        refreshToken: "shprt_old_222222",
        expiresAt: new Date(Date.now() - 5_000).toISOString(),
        grantType: "oauth",
      },
      fetchMock as unknown as typeof fetch,
      {
        oauthConfig: { clientId: "cid", clientSecret: "csec" },
        onCredentialsRefreshed: onRefreshed,
      },
    );

    const info = await connector.verifyConnection();
    expect(info).toEqual({ storeName: "Lahore Boutique", currency: "PKR" });
    expect(onRefreshed).toHaveBeenCalledTimes(1);
    expect(onRefreshed.mock.calls[0]?.[0].accessToken).toBe("shpat_new_999999");
  });

  it("supports client_credentials fallback refresh", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ access_token: "shpat_cc_123456", expires_in: 86400 }), {
        status: 200,
      }),
    );

    const creds = await requestShopifyClientCredentialsToken({
      shop: "org-dev.myshopify.com",
      clientId: "cid",
      clientSecret: "csec",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(creds.grantType).toBe("client_credentials");
    expect(creds.accessToken).toBe("shpat_cc_123456");
  });

  it("treats already-registered webhooks (422 already been taken) as success", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ webhook: { id: 1 } }), { status: 201 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ errors: { address: ["for this topic has already been taken"] } }), {
          status: 422,
        }),
      );

    const result = await registerShopifyWebhooks({
      storeUrl: "https://demo.myshopify.com",
      accessToken: "shpat_12345678",
      callbackUrl: "https://api.example.com/api/v1/webhooks/shopify",
      topics: ["products/update", "orders/create"],
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.registered).toEqual(["products/update", "orders/create"]);
    expect(result.failed).toEqual([]);
  });
});
