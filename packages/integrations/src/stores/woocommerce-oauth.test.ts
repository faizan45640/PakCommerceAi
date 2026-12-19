import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

import {
  buildWooCommerceAuthorizeUrl,
  normalizeHttpsStoreUrl,
  registerWooCommerceWebhooks,
  verifyWooCommerceWebhookHmac,
} from "./index.js";

describe("normalizeHttpsStoreUrl", () => {
  it("adds https:// and strips trailing slash", () => {
    expect(normalizeHttpsStoreUrl("shop.example.pk/")).toBe("https://shop.example.pk");
    expect(normalizeHttpsStoreUrl("https://shop.example.pk/store/")).toBe(
      "https://shop.example.pk/store",
    );
  });

  it("rejects plain http URLs", () => {
    expect(() => normalizeHttpsStoreUrl("http://shop.example.pk")).toThrow(/HTTPS/);
  });
});

describe("buildWooCommerceAuthorizeUrl", () => {
  it("builds a valid /wc-auth/v1/authorize URL", () => {
    const url = buildWooCommerceAuthorizeUrl({
      storeUrl: "https://lahore-fashion.pk/",
      userId: "nonce_abc123",
      returnUrl: "http://localhost:3000/dashboard/settings?woocommerce=connected",
      callbackUrl: "https://pakcommerce-api.onrender.com/api/v1/stores/woocommerce/callback",
    });

    expect(url).toContain("https://lahore-fashion.pk/wc-auth/v1/authorize?");
    expect(url).toContain("scope=read_write");
    expect(url).toContain("user_id=nonce_abc123");
    expect(url).toContain("callback_url=https%3A%2F%2Fpakcommerce-api.onrender.com");
  });
});

describe("verifyWooCommerceWebhookHmac", () => {
  const secret = "wc_wh_secret_123";

  it("verifies base64 HMAC over exact raw bytes", () => {
    const raw = Buffer.from('{"id":42,"name":"Lawn Suit"}', "utf8");
    const sig = createHmac("sha256", secret).update(raw).digest("base64");

    expect(verifyWooCommerceWebhookHmac(raw, sig, secret)).toBe(true);
    expect(verifyWooCommerceWebhookHmac(Buffer.from('{"id":43}', "utf8"), sig, secret)).toBe(false);
    expect(verifyWooCommerceWebhookHmac(raw, undefined, secret)).toBe(false);
  });
});

describe("registerWooCommerceWebhooks", () => {
  it("records registered and failed topics cleanly", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 1 }), { status: 201 }))
      .mockResolvedValueOnce(new Response("Forbidden", { status: 403 }));

    const result = await registerWooCommerceWebhooks({
      storeUrl: "https://lahore-fashion.pk",
      consumerKey: "ck_123456",
      consumerSecret: "cs_abcdef",
      callbackUrl: "https://pakcommerce-api.onrender.com/api/v1/webhooks/woocommerce",
      topics: ["product.updated", "order.created"],
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.registered).toEqual(["product.updated"]);
    expect(result.failed).toEqual([{ topic: "order.created", reason: "HTTP 403" }]);
  });
});
