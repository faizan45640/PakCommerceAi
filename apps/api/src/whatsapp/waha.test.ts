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
  maxOutboundPerHour: 120,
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
      maxOutboundPerHour: 120,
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

  it("rewrites local or http WAHA media URLs to the configured baseUrl origin", async () => {
    const provider = new WahaProvider(CONFIG);

    const parsed = await provider.parseInbound({
      event: "message",
      payload: {
        id: "false_923454655247@c.us_VM1",
        from: "923454655247@c.us",
        fromMe: false,
        body: null,
        hasMedia: true,
        media: {
          url: "http://localhost:3000/api/files/default/voice.oga",
          mimetype: "audio/ogg; codecs=opus",
        },
      },
    });
    expect(parsed.messages[0]?.media).toEqual([
      {
        url: `${new URL(CONFIG.baseUrl).origin}/api/files/default/voice.oga`,
        contentType: "audio/ogg; codecs=opus",
      },
    ]);

    const relative = await provider.parseInbound({
      event: "message",
      payload: {
        id: "false_923454655247@c.us_VM2",
        from: "923454655247@c.us",
        fromMe: false,
        body: null,
        hasMedia: true,
        media: {
          url: "/api/files/default/voice2.oga",
          mimetype: "audio/ogg; codecs=opus",
        },
      },
    });
    expect(relative.messages[0]?.media).toEqual([
      {
        url: `${new URL(CONFIG.baseUrl).origin}/api/files/default/voice2.oga`,
        contentType: "audio/ogg; codecs=opus",
      },
    ]);
  });

  it("maps message.ack events to DeliveryStatus", async () => {
    const provider = new WahaProvider(CONFIG);
    const parsed = await provider.parseInbound({
      event: "message.ack",
      payload: { id: "msg-1", ack: 2 },
    });
    expect(parsed.statuses).toEqual([{ providerMessageId: "msg-1", status: "delivered" }]);
  });

  it("sends text via WAHA /api/sendText with typing indicator and hourly cap", async () => {
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify({ id: "waha-msg-123" }), { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    const provider = new WahaProvider(
      { ...CONFIG, maxOutboundPerHour: 2 },
      { typingDelayMs: { min: 1, max: 2 }, minGapMs: 0 },
    );
    const id = await provider.sendText("+923454655247", "Waalaikum assalam!");
    expect(id).toBe("waha-msg-123");
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      "https://waha.example.com/api/startTyping",
      "https://waha.example.com/api/stopTyping",
      "https://waha.example.com/api/sendText",
    ]);

    await provider.sendText("+923454655247", "Second message");
    await expect(provider.sendText("+923454655247", "Third message")).rejects.toThrow(/safety cap/i);
  });

  it("remembers @lid JIDs from inbound and retries @c.us -> @lid on 500", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("No LID for user", { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "waha-lid-1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const provider = new WahaProvider(CONFIG, { typingDelayMs: { min: 0, max: 0 }, minGapMs: 0 });
    const id = await provider.sendText("+147575780941958", "Hello!");
    expect(id).toBe("waha-lid-1");
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({
      chatId: "147575780941958@c.us",
    });
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toMatchObject({
      chatId: "147575780941958@lid",
    });
  });

  it("resolves @lid inbound JIDs to real phone numbers from metadata and replies to the @lid", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "waha-reply-1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const provider = new WahaProvider(CONFIG, { typingDelayMs: { min: 0, max: 0 }, minGapMs: 0 });
    const parsed = await provider.parseInbound({
      event: "message",
      session: "default",
      payload: {
        id: "msg-lid-meta",
        from: "277210376184056@lid",
        body: "Salam",
        _data: {
          notifyName: "faizan45640",
          key: { remoteJidAlt: "923454655247@s.whatsapp.net" },
        },
      },
    });
    expect(parsed.messages[0]?.from).toBe("+923454655247");

    await provider.sendText("+923454655247", "Waalaikum assalam!");
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({
      chatId: "277210376184056@lid",
    });
  });

  it("falls back to WAHA /api/{session}/lids/{lid} lookup when metadata lacks real phone", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ pn: "923287639522@c.us" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const provider = new WahaProvider(CONFIG, { typingDelayMs: { min: 0, max: 0 }, minGapMs: 0 });
    const parsed = await provider.parseInbound({
      event: "message",
      session: "default",
      payload: {
        id: "msg-lid-api",
        from: "207722133885052@lid",
        body: "Hello",
      },
    });
    expect(parsed.messages[0]?.from).toBe("+923287639522");
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://waha.example.com/api/default/lids/207722133885052%40lid",
    );
  });
});
