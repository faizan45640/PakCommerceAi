import { createHmac, randomUUID } from "node:crypto";

import type { MessageMedia } from "@pakcommerce/shared";
import { z } from "zod";

import { safeEqual } from "./meta-cloud.js";
import {
  WhatsAppProviderError,
  type DeliveryStatus,
  type InboundMessage,
  type ParsedInbound,
  type StatusUpdate,
  type WhatsAppProvider,
} from "./provider.js";

/**
 * WAHA (WhatsApp HTTP API) adapter for self-hosted WhatsApp Web sessions.
 *
 * SPIKE-ONLY CONFIG, like Meta and Twilio: one session, one workspace, from env.
 */

export interface WahaConfig {
  baseUrl: string;
  apiKey: string;
  webhookSecret: string;
  session: string;
  workspaceId: string;
  maxOutboundPerHour: number;
}

export interface WahaProviderOptions {
  /** Jittered typing delay before sending (defaults to 1200–2500 ms). */
  typingDelayMs?: { min: number; max: number };
  /** Minimum gap between consecutive outbound messages (defaults to 1500 ms). */
  minGapMs?: number;
}

const REQUIRED_ENV = ["WAHA_BASE_URL", "WAHA_API_KEY", "WAHA_WEBHOOK_SECRET", "WHATSAPP_WORKSPACE_ID"] as const;
const DEFAULT_MAX_OUTBOUND_PER_HOUR = 120;

/** Null (feature off) unless every required variable is set. */
export function getWahaConfig(env: NodeJS.ProcessEnv = process.env): WahaConfig | null {
  if (REQUIRED_ENV.some((key) => !env[key]?.trim())) return null;
  const rawCap = Number(env.WAHA_MAX_OUTBOUND_PER_HOUR);
  const maxOutboundPerHour =
    Number.isFinite(rawCap) && rawCap > 0 ? Math.floor(rawCap) : DEFAULT_MAX_OUTBOUND_PER_HOUR;

  return {
    baseUrl: env.WAHA_BASE_URL!.trim().replace(/\/+$/, ""),
    apiKey: env.WAHA_API_KEY!.trim(),
    webhookSecret: env.WAHA_WEBHOOK_SECRET!.trim(),
    session: env.WAHA_SESSION?.trim() || "default",
    workspaceId: env.WHATSAPP_WORKSPACE_ID!.trim(),
    maxOutboundPerHour,
  };
}

/** Normalizes a phone or JID into a WAHA chatId (`923001234567@c.us`). */
export function toWahaChatId(phoneOrJid: string): string {
  const trimmed = phoneOrJid.trim();
  if (trimmed.includes("@")) return trimmed;
  const digits = trimmed.replace(/^whatsapp:/i, "").replace(/[^\d]/g, "");
  return `${digits}@c.us`;
}

/** Extracts an E.164-style `+digits` phone number from a direct WhatsApp JID, or null for groups/broadcasts. */
export function fromWahaChatId(chatId: string): string | null {
  const trimmed = chatId.trim();
  if (!trimmed || trimmed.endsWith("@g.us") || trimmed === "status@broadcast") return null;
  const local = trimmed.split("@")[0]?.replace(/[^\d]/g, "") ?? "";
  return local ? `+${local}` : null;
}

function phoneFromJidIfReal(candidate: unknown): string | null {
  if (typeof candidate !== "string") return null;
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.endsWith("@lid") || trimmed.endsWith("@g.us") || trimmed === "status@broadcast") {
    return null;
  }
  return fromWahaChatId(trimmed);
}

/**
 * Checks known WAHA/Baileys/GOWS metadata fields for the real phone JID when
 * `payload.from` is a privacy-masked `@lid` identifier.
 */
function extractPhoneFromWahaData(data: Record<string, unknown> | undefined): string | null {
  if (!data) return null;
  const key = data.key as Record<string, unknown> | undefined;
  const info = data.Info as Record<string, unknown> | undefined;
  for (const candidate of [
    key?.remoteJidAlt,
    key?.senderPn,
    key?.participantAlt,
    info?.SenderAlt,
    data.senderPn,
  ]) {
    const phone = phoneFromJidIfReal(candidate);
    if (phone) return phone;
  }
  return null;
}

const wahaMessagePayloadSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  fromMe: z.boolean().optional(),
  body: z.string().nullable().optional(),
  hasMedia: z.boolean().optional(),
  media: z
    .object({
      url: z.string().min(1).optional(),
      mimetype: z.string().optional(),
    })
    .nullable()
    .optional(),
  _data: z
    .object({
      notifyName: z.string().optional(),
    })
    .passthrough()
    .optional(),
});

const wahaAckPayloadSchema = z.object({
  id: z.string().min(1),
  ack: z.number().int(),
});

const wahaWebhookSchema = z.object({
  event: z.string(),
  session: z.string().optional(),
  payload: z.unknown(),
});

const ACK_MAP: Record<number, DeliveryStatus> = {
  [-1]: "failed",
  1: "sent",
  2: "delivered",
  3: "read",
  4: "read",
};

function readHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const value = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(value)) return value[0]?.trim();
  return typeof value === "string" ? value.trim() : undefined;
}

const ONE_HOUR_MS = 60 * 60 * 1000;

/**
 * WAHA inside Docker/VM often emits `http://localhost:3000/api/files/...` (or an
 * `http://` URL on the same host) even when accessed through an HTTPS tunnel/proxy.
 * Rewrite those to `baseUrl` so `messageMediaSchema` (HTTPS-only) accepts them and
 * the API can actually download the bytes from the reachable WAHA endpoint.
 */
export function normalizeWahaMediaUrl(rawUrl: string, baseUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return rawUrl;
  try {
    const base = new URL(baseUrl);
    const parsed = new URL(trimmed, base);
    const host = parsed.hostname.toLowerCase();
    const isLocalHost = host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0";
    if (isLocalHost || (parsed.protocol === "http:" && host === base.hostname.toLowerCase())) {
      return `${base.origin}${parsed.pathname}${parsed.search}`;
    }
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

export class WahaProvider implements WhatsAppProvider {
  private readonly config: WahaConfig;
  private readonly typingDelayMs: { min: number; max: number };
  private readonly minGapMs: number;
  private sendQueue: Promise<void> = Promise.resolve();
  private lastSentAt = 0;
  private readonly sentTimestamps: number[] = [];
  private readonly chatIdByFrom = new Map<string, string>();

  constructor(config: WahaConfig, options: WahaProviderOptions = {}) {
    this.config = config;
    this.typingDelayMs = options.typingDelayMs ?? { min: 1200, max: 2500 };
    this.minGapMs = options.minGapMs ?? 1500;
  }

  /**
   * Accepts either WAHA's `X-Webhook-Hmac` (HMAC-SHA512 over raw JSON body)
   * or a direct `X-Webhook-Secret` header matching `WAHA_WEBHOOK_SECRET`.
   */
  verifyRequest(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): boolean {
    const hmacHeader = readHeader(headers, "x-webhook-hmac");
    if (hmacHeader) {
      const expected = createHmac("sha512", this.config.webhookSecret).update(rawBody).digest("hex");
      return safeEqual(hmacHeader.toLowerCase(), expected.toLowerCase());
    }

    const secretHeader = readHeader(headers, "x-webhook-secret");
    if (secretHeader) {
      return safeEqual(secretHeader, this.config.webhookSecret);
    }

    return false;
  }

  async parseInbound(payload: unknown): Promise<ParsedInbound> {
    const parsed = wahaWebhookSchema.safeParse(payload);
    if (!parsed.success) return { messages: [], statuses: [] };

    const { event } = parsed.data;

    if (event === "message") {
      const msg = wahaMessagePayloadSchema.safeParse(parsed.data.payload);
      if (!msg.success || msg.data.fromMe) return { messages: [], statuses: [] };

      const rawFrom = msg.data.from.trim();
      let from = fromWahaChatId(rawFrom);
      if (!from) return { messages: [], statuses: [] };

      if (rawFrom.endsWith("@lid")) {
        const fromMeta = extractPhoneFromWahaData(msg.data._data);
        const resolved = fromMeta ?? (await this.resolveLidToPhone(rawFrom));
        if (resolved) from = resolved;
      }

      this.chatIdByFrom.set(from, rawFrom);

      const media: MessageMedia[] = [];
      if (msg.data.media?.url) {
        media.push({
          url: normalizeWahaMediaUrl(msg.data.media.url, this.config.baseUrl),
          contentType: msg.data.media.mimetype?.trim().slice(0, 100) || "application/octet-stream",
        });
      }

      const body = msg.data.body?.trim() ? msg.data.body : null;
      if (body === null && media.length === 0) return { messages: [], statuses: [] };

      const inbound: InboundMessage = {
        providerMessageId: msg.data.id,
        from,
        profileName: msg.data._data?.notifyName?.trim() || null,
        body,
        media,
      };
      return { messages: [inbound], statuses: [] };
    }

    if (event === "message.ack") {
      const ack = wahaAckPayloadSchema.safeParse(parsed.data.payload);
      if (!ack.success) return { messages: [], statuses: [] };
      const status = ACK_MAP[ack.data.ack];
      if (!status) return { messages: [], statuses: [] };
      const update: StatusUpdate = {
        providerMessageId: ack.data.id,
        status,
      };
      return { messages: [], statuses: [update] };
    }

    return { messages: [], statuses: [] };
  }

  private async resolveLidToPhone(lid: string): Promise<string | null> {
    try {
      const url = `${this.config.baseUrl}/api/${encodeURIComponent(this.config.session)}/lids/${encodeURIComponent(lid)}`;
      const response = await fetch(url, {
        method: "GET",
        headers: { "X-Api-Key": this.config.apiKey },
        signal: AbortSignal.timeout(3_000),
      });
      if (!response.ok) return null;
      const data = (await response.json()) as { pn?: string | null } | null;
      return phoneFromJidIfReal(data?.pn);
    } catch {
      return null;
    }
  }

  private async postTyping(endpoint: "startTyping" | "stopTyping", chatId: string): Promise<void> {
    try {
      await fetch(`${this.config.baseUrl}/api/${endpoint}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Api-Key": this.config.apiKey,
        },
        body: JSON.stringify({ session: this.config.session, chatId }),
      });
    } catch {
      // Typing indicator is best-effort; never block a real reply if WAHA skips it.
    }
  }

  private computeTypingDelay(body: string): number {
    const { min, max } = this.typingDelayMs;
    if (max <= 0) return 0;
    const span = Math.max(0, max - min);
    const lengthFactor = Math.min(1, body.length / 180);
    const jitter = Math.random() * 0.35;
    return Math.round(min + span * Math.min(1, lengthFactor * 0.75 + jitter));
  }

  private checkHourlyCap(now: number): void {
    while (this.sentTimestamps.length > 0 && now - this.sentTimestamps[0]! > ONE_HOUR_MS) {
      this.sentTimestamps.shift();
    }
    if (this.sentTimestamps.length >= this.config.maxOutboundPerHour) {
      throw new WhatsAppProviderError(
        "WAHA hourly outbound safety cap reached.",
        429,
        undefined,
        "other",
      );
    }
  }

  async sendText(to: string, body: string): Promise<string> {
    const run = async (): Promise<string> => {
      const now = Date.now();
      this.checkHourlyCap(now);

      // Serialize outbound messages with a minimum gap to avoid burst-send flags.
      const waitForGap = Math.max(0, this.lastSentAt + this.minGapMs - now);
      if (waitForGap > 0) await sleep(waitForGap);

      const chatId = this.chatIdByFrom.get(to) ?? toWahaChatId(to);
      const typingMs = this.computeTypingDelay(body);
      if (typingMs > 0) {
        await this.postTyping("startTyping", chatId);
        await sleep(typingMs);
        await this.postTyping("stopTyping", chatId);
      }

      const postSendText = (targetChatId: string) =>
        fetch(`${this.config.baseUrl}/api/sendText`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Api-Key": this.config.apiKey,
          },
          body: JSON.stringify({
            session: this.config.session,
            chatId: targetChatId,
            text: body,
          }),
        });

      let response = await postSendText(chatId);
      if (!response.ok && response.status === 500 && chatId.endsWith("@c.us")) {
        const lidChatId = chatId.replace(/@c\.us$/, "@lid");
        const retry = await postSendText(lidChatId);
        if (retry.ok) {
          this.chatIdByFrom.set(to, lidChatId);
          response = retry;
        }
      }

      this.lastSentAt = Date.now();

      if (!response.ok) {
        const reason = response.status === 401 || response.status === 403 ? "token" : "other";
        throw new WhatsAppProviderError(`WAHA request failed (${response.status}).`, response.status, undefined, reason);
      }

      this.sentTimestamps.push(this.lastSentAt);
      const data = (await response.json().catch(() => null)) as { id?: string; key?: { id?: string } } | null;
      return data?.id ?? data?.key?.id ?? `waha-${randomUUID()}`;
    };

    const next = this.sendQueue.then(run, run);
    this.sendQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
}
