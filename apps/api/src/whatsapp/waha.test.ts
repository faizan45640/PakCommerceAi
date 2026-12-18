import { createHmac } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import { getWhatsAppProviderName } from "./config.js";
import { fromWahaChatId, getWahaConfig, toWahaChatId, WahaProvider, type WahaConfig } from "./waha.js";

const CONFIG: WahaConfig = {
  baseUrl: "https://waha.example.com",
  apiKey: "secret-key",
  webhookSecret: "hook-secret",
  session: "default",
  workspaceId: "1f501e85-f3ea-45be-a86f-ccfdcb9d2cec",
};

describe("WAHA config & helpers", () => {
  it("recognises waha in WHATSAPP_PROVIDER", () => {
    expect(getWhatsAppProviderName({ WHATSAPP_PROVIDER: "WAHA" })).toBe("waha");
  });

  it("returns null when any required env var is missing", () => {
    expect(getWahaConfig({ WAHA_BASE_URL: "https://waha.example.com" })).toBeNull();
  });

  it("parses complete env and trims trailing slashes", () => {
    const parsed = getWahaConfig({
      WAHA_BASE_URL: "https://waha.example.com///",
      WAHA_API_KEY: "k",
      WAHA_WEBHOOK_SECRET: "s",
      WHATSAPP_WORKSPACE_ID: "ws-1",
    });
    expect(parsed).toEqual({
      baseUrl: "https://waha.example.com",
      apiKey: "k",
      webhookSecret: "s",
      session: "default",
      workspaceId: "ws-1",
    });
  });

  it("normalises phone numbers and JIDs", () => {
    expect(toWahaChatId("+92 345 4655247")).toBe("923454655247@c.us");
    expect(toWahaChatId("whatsapp:+923454655247")).toBe("923454655247@c.us");
    expect(toWahaChatId("923454655247@c.us")).toBe("923454655247@c.us");
    expect(fromWahaChatId("923454655247@c.us")).toBe("+923454655247");
    expect(fromWahaChatId("12345@g.us")).toBeNull();
    expect(fromWahaChatId("status@broadcast")).toBeNull();
  });
});

describe("WahaProvider", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("verifies X-Webhook-Hmac (SHA-512) and X-Webhook-Secret", () => {
    const provider = new WahaProvider(CONFIG);
    const raw = Buffer.from('{"event":"message"}');
    const hmac = createHmac("sha512", CONFIG.webhookSecret).update(raw).digest("hex");

    expect(provider.verifyRequest(raw, { "x-webhook-hmac": hmac })).toBe(true);
    expect(provider.verifyRequest(raw, { "x-webhook-hmac": "bad" })).toBe(false);
    expect(provider.verifyRequest(raw, { "x-webhook-secret": CONFIG.webhookSecret })).toBe(true);
    expect(provider.verifyRequest(raw, {})).toBe(false);
  });

  it("parses inbound direct messages and ignores fromMe / groups", async () => {
    const provider = new WahaProvider(CONFIG);

    const direct = await provider.parseInbound({
      event: "message",
      payload: {
        id: "true_923454655247@c.us_ABC",
        from: "923454655247@c.us",
        fromMe: false,
        body: "Assalam o alaikum",
        _data: { notifyName: "Faizan" },
      },
    });
    expect(direct.messages).toEqual([
      {
        providerMessageId: "true_923454655247@c.us_ABC",
        from: "+923454655247",
        profileName: "Faizan",
        body: "Assalam o alaikum",
        media: [],
      },
    ]);

    const selfMsg = await provider.parseInbound({
      event: "message",
      payload: { id: "1", from: "923454655247@c.us", fromMe: true, body: "hi" },
    });
    expect(selfMsg.messages).toEqual([]);

    const groupMsg = await provider.parseInbound({
      event: "message",
      payload: { id: "2", from: "1203630@g.us", fromMe: false, body: "hi" },
    });
    expect(groupMsg.messages).toEqual([]);
  });

  it("maps message.ack events to DeliveryStatus", async () => {
    const provider = new WahaProvider(CONFIG);
    const parsed = await provider.parseInbound({
      event: "message.ack",
      payload: { id: "msg-1", ack: 2 },
    });
    expect(parsed.statuses).toEqual([{ providerMessageId: "msg-1", status: "delivered" }]);
  });

  it("sends text via WAHA /api/sendText", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "waha-msg-123" }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const provider = new WahaProvider(CONFIG);
    const id = await provider.sendText("+923454655247", "Waalaikum assalam!");
    expect(id).toBe("waha-msg-123");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://waha.example.com/api/sendText",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "X-Api-Key": "secret-key" }),
      }),
    );
  });
});
