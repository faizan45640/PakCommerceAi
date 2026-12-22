import { isSupabaseStorageUrl, uploadVoiceNoteToStorage, VOICE_NOTES_BUCKET } from "../lib/storage.js";

/**
 * WhatsApp voice-note transcription using Google AI Studio's `gemini-3.8-flash`
 * model via the `v1beta/interactions` REST API.
 *
 * Keeps zero extra SDK dependencies and degrades gracefully (returns no transcript
 * instead of crashing the sales-agent turn) if `GEMINI_API_KEY` is unset, the audio
 * cannot be downloaded, or Gemini returns an error.
 */

export const DEFAULT_GEMINI_TRANSCRIBE_MODEL = "gemini-3.8-flash";
const FALLBACK_GEMINI_TRANSCRIBE_MODEL = "gemini-transcribe-1";
const GEMINI_INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";
const TRANSCRIBE_PROMPT =
  "Transcribe this WhatsApp customer voice note accurately word-for-word. It may be in Urdu, Roman Urdu, English, or a mix of these languages. Return only the transcription text with no extra commentary or labels.";
const MAX_AUDIO_BYTES = 16 * 1024 * 1024; // 16 MB (WhatsApp inbound limit)
const DOWNLOAD_TIMEOUT_MS = 15_000;
const TRANSCRIBE_TIMEOUT_MS = 30_000;

export interface MessageMediaRecord {
  url?: string;
  contentType?: string;
  transcript?: string;
  [key: string]: unknown;
}

export interface TranscriptionOptions {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  /** When provided, downloaded audio bytes are persisted permanently to Supabase Storage. */
  workspaceId?: string;
  messageId?: string;
}

/** True for `audio/*` MIME types (including parameters such as `; codecs=opus`). */
export function isAudioContentType(contentType: string | undefined): boolean {
  if (!contentType) return false;
  return contentType.trim().toLowerCase().startsWith("audio/");
}

/** Strips MIME parameters: `audio/ogg; codecs=opus` -> `audio/ogg`. */
export function normalizeAudioMimeType(contentType: string): string {
  const base = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (base === "audio/opus") return "audio/ogg";
  return base || "audio/ogg";
}

function isTwilioHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "twilio.com" || host.endsWith(".twilio.com");
  } catch {
    return false;
  }
}

function isWahaOrigin(url: string, env: NodeJS.ProcessEnv): boolean {
  const baseUrl = env.WAHA_BASE_URL?.trim();
  if (!baseUrl) return false;
  try {
    return new URL(url).origin.toLowerCase() === new URL(baseUrl).origin.toLowerCase();
  } catch {
    return false;
  }
}

function isMetaHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host === "graph.facebook.com" ||
      host.endsWith(".facebook.com") ||
      host.endsWith(".fbcdn.net") ||
      host.endsWith(".fbsbx.com") ||
      host.endsWith(".whatsapp.net")
    );
  } catch {
    return false;
  }
}

function buildMediaAuthHeaders(url: string, env: NodeJS.ProcessEnv): Record<string, string> {
  if (isTwilioHost(url)) {
    const sid = env.TWILIO_ACCOUNT_SID?.trim();
    const token = env.TWILIO_AUTH_TOKEN?.trim();
    if (sid && token) {
      return { Authorization: `Basic ${Buffer.from(`${sid}:${token}`, "utf8").toString("base64")}` };
    }
  }
  if (isWahaOrigin(url, env)) {
    const apiKey = env.WAHA_API_KEY?.trim();
    if (apiKey) {
      return { "X-Api-Key": apiKey };
    }
  }
  if (isMetaHost(url)) {
    const accessToken = env.WHATSAPP_ACCESS_TOKEN?.trim();
    if (accessToken) {
      return { Authorization: `Bearer ${accessToken}` };
    }
  }
  return {};
}

/**
 * Downloads audio media bytes with redirect-safe auth handling (provider headers
 * are attached only for matching Twilio, WAHA, or Meta hosts and stripped on any
 * cross-host redirect).
 */
export async function downloadAudioMedia(
  url: string,
  options: TranscriptionOptions = {},
): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;

  let currentUrl = url;
  for (let hop = 0; hop < 3; hop += 1) {
    const authHeaders = buildMediaAuthHeaders(currentUrl, env);
    let response: Response;
    try {
      response = await fetchImpl(currentUrl, {
        method: "GET",
        redirect: "manual",
        ...(Object.keys(authHeaders).length > 0 ? { headers: authHeaders } : {}),
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });
    } catch (error) {
      console.warn(
        "[voice-transcription] Audio download failed:",
        error instanceof Error ? error.name : "error",
      );
      return null;
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) return null;
      try {
        currentUrl = new URL(location, currentUrl).toString();
      } catch {
        return null;
      }
      continue;
    }

    if (!response.ok) {
      console.warn(`[voice-transcription] Audio download HTTP ${response.status}`);
      return null;
    }

    const declaredLength = Number(response.headers.get("content-length") ?? "0");
    if (Number.isFinite(declaredLength) && declaredLength > MAX_AUDIO_BYTES) {
      console.warn("[voice-transcription] Audio exceeds 16 MB limit; skipping.");
      return null;
    }

    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength === 0 || arrayBuffer.byteLength > MAX_AUDIO_BYTES) {
      return null;
    }

    const headerMime = response.headers.get("content-type");
    return {
      bytes: new Uint8Array(arrayBuffer),
      mimeType: normalizeAudioMimeType(
        isAudioContentType(headerMime ?? undefined) ? headerMime! : "audio/ogg",
      ),
    };
  }

  return null;
}

/** Extracts transcript text from Gemini Interactions / GenerateContent / Transcribe response shapes. */
export function extractTranscriptText(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const obj = payload as Record<string, unknown>;

  if (typeof obj.output_text === "string" && obj.output_text.trim()) {
    return obj.output_text.trim();
  }
  if (typeof obj.transcript === "string" && obj.transcript.trim()) {
    return obj.transcript.trim();
  }
  if (Array.isArray(obj.segments)) {
    const segs = obj.segments
      .map((s) => (s && typeof s === "object" && typeof (s as { text?: unknown }).text === "string" ? (s as { text: string }).text.trim() : ""))
      .filter(Boolean);
    if (segs.length > 0) return segs.join(" ").trim();
  }

  const outputs = obj.outputs;
  if (Array.isArray(outputs)) {
    const parts: string[] = [];
    for (const item of outputs) {
      if (!item || typeof item !== "object") continue;
      const entry = item as Record<string, unknown>;
      if (typeof entry.text === "string" && entry.text.trim()) {
        parts.push(entry.text.trim());
      } else if (Array.isArray(entry.content)) {
        for (const block of entry.content) {
          if (
            block &&
            typeof block === "object" &&
            typeof (block as { text?: unknown }).text === "string" &&
            (block as { text: string }).text.trim()
          ) {
            parts.push((block as { text: string }).text.trim());
          }
        }
      }
    }
    if (parts.length > 0) return parts.join("\n").trim();
  }

  const candidates = obj.candidates;
  if (Array.isArray(candidates)) {
    const parts: string[] = [];
    for (const cand of candidates) {
      const content = cand && typeof cand === "object" ? (cand as { content?: { parts?: unknown[] } }).content : undefined;
      if (Array.isArray(content?.parts)) {
        for (const p of content.parts) {
          if (p && typeof p === "object" && typeof (p as { text?: unknown }).text === "string" && (p as { text: string }).text.trim()) {
            parts.push((p as { text: string }).text.trim());
          }
        }
      }
    }
    if (parts.length > 0) return parts.join("\n").trim();
  }

  return null;
}

/** Calls `gemini-3.8-flash` (or `GEMINI_TRANSCRIBE_MODEL`) with retry & `gemini-transcribe-1` fallback on 429/5xx. */
export async function transcribeAudioWithGemini(
  audioBytes: Uint8Array,
  mimeType: string,
  options: TranscriptionOptions = {},
): Promise<string | null> {
  const env = options.env ?? process.env;
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    console.info("[voice-transcription] GEMINI_API_KEY not configured; skipping transcription.");
    return null;
  }

  const primaryModel = env.GEMINI_TRANSCRIBE_MODEL?.trim() || DEFAULT_GEMINI_TRANSCRIBE_MODEL;
  const modelsToTry =
    primaryModel === FALLBACK_GEMINI_TRANSCRIBE_MODEL
      ? [primaryModel]
      : [primaryModel, FALLBACK_GEMINI_TRANSCRIBE_MODEL];
  const fetchImpl = options.fetchImpl ?? fetch;
  const base64Data = Buffer.from(audioBytes).toString("base64");
  const normalizedMime = normalizeAudioMimeType(mimeType);

  for (let i = 0; i < modelsToTry.length; i += 1) {
    const model = modelsToTry[i]!;
    const input =
      model === FALLBACK_GEMINI_TRANSCRIBE_MODEL
        ? [
            {
              type: "audio",
              mime_type: normalizedMime,
              data: base64Data,
            },
          ]
        : [
            {
              type: "text",
              text: TRANSCRIBE_PROMPT,
            },
            {
              type: "audio",
              mime_type: normalizedMime,
              data: base64Data,
            },
          ];

    let response: Response;
    try {
      response = await fetchImpl(GEMINI_INTERACTIONS_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({ model, input }),
        signal: AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS),
      });
    } catch (error) {
      console.warn(
        `[voice-transcription] Gemini (${model}) request failed:`,
        error instanceof Error ? error.name : "error",
      );
      continue;
    }

    if (!response.ok) {
      console.warn(`[voice-transcription] Gemini (${model}) HTTP ${response.status}`);
      if ((response.status === 429 || response.status >= 500) && i + 1 < modelsToTry.length) {
        continue;
      }
      return null;
    }

    const data = await response.json().catch(() => null);
    const text = extractTranscriptText(data);
    if (text) return text;
    const keys = data && typeof data === "object" ? Object.keys(data as Record<string, unknown>).join(",") : typeof data;
    console.warn(`[voice-transcription] Gemini (${model}) returned no transcript (keys: ${keys})`);
  }

  return null;
}

/**
 * Transcribes any `audio/*` items in a message's `media` array that don't already
 * have a `transcript`. Returns the updated array and whether any transcript was added.
 */
export async function transcribeMessageMedia(
  media: MessageMediaRecord[],
  options: TranscriptionOptions = {},
): Promise<{ media: MessageMediaRecord[]; changed: boolean }> {
  const env = options.env ?? process.env;
  const hasGeminiKey = Boolean(env.GEMINI_API_KEY?.trim());
  const canPersist = Boolean(options.workspaceId && options.messageId);
  if (media.length === 0 || (!hasGeminiKey && !canPersist)) {
    return { media, changed: false };
  }

  let changed = false;
  const updated: MessageMediaRecord[] = [];

  for (let index = 0; index < media.length; index += 1) {
    const item = media[index]!;
    const contentType = typeof item.contentType === "string" ? item.contentType : "";
    const url = typeof item.url === "string" ? item.url : "";
    const existingTranscript = typeof item.transcript === "string" ? item.transcript.trim() : "";
    const alreadyStored = Boolean(url && isSupabaseStorageUrl(url, VOICE_NOTES_BUCKET));

    const needsTranscript = hasGeminiKey && !existingTranscript;
    const needsPersist = canPersist && !alreadyStored;

    if (!isAudioContentType(contentType) || !url || (!needsTranscript && !needsPersist)) {
      updated.push(item);
      continue;
    }

    const downloaded = await downloadAudioMedia(url, options);
    if (!downloaded) {
      updated.push(item);
      continue;
    }

    let nextItem: MessageMediaRecord = item;
    let itemChanged = false;

    if (needsPersist && options.workspaceId && options.messageId) {
      const permanentUrl = await uploadVoiceNoteToStorage(
        options.workspaceId,
        options.messageId,
        index,
        downloaded.bytes,
        contentType || downloaded.mimeType,
      );
      if (permanentUrl && permanentUrl !== url) {
        nextItem = { ...nextItem, url: permanentUrl };
        itemChanged = true;
      }
    }

    if (needsTranscript) {
      const transcript = await transcribeAudioWithGemini(
        downloaded.bytes,
        contentType || downloaded.mimeType,
        options,
      );
      if (transcript) {
        nextItem = { ...nextItem, transcript };
        itemChanged = true;
      }
    }

    updated.push(nextItem);
    if (itemChanged) changed = true;
  }

  return { media: updated, changed };
}
