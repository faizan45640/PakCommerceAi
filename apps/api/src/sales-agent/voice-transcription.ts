/**
 * WhatsApp voice-note transcription using Google AI Studio's `gemini-transcribe-1`
 * model via the `v1beta/interactions` REST API.
 *
 * Keeps zero extra SDK dependencies and degrades gracefully (returns no transcript
 * instead of crashing the sales-agent turn) if `GEMINI_API_KEY` is unset, the audio
 * cannot be downloaded, or Gemini returns an error.
 */

export const DEFAULT_GEMINI_TRANSCRIBE_MODEL = "gemini-transcribe-1";
const GEMINI_INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";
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

function buildTwilioAuthHeader(url: string, env: NodeJS.ProcessEnv): string | null {
  if (!isTwilioHost(url)) return null;
  const sid = env.TWILIO_ACCOUNT_SID?.trim();
  const token = env.TWILIO_AUTH_TOKEN?.trim();
  if (!sid || !token) return null;
  return `Basic ${Buffer.from(`${sid}:${token}`, "utf8").toString("base64")}`;
}

/**
 * Downloads audio media bytes with redirect-safe auth handling (Twilio Basic auth
 * is attached only for `*.twilio.com` and stripped on any cross-host redirect).
 */
export async function downloadAudioMedia(
  url: string,
  options: TranscriptionOptions = {},
): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;

  let currentUrl = url;
  for (let hop = 0; hop < 3; hop += 1) {
    const authHeader = buildTwilioAuthHeader(currentUrl, env);
    let response: Response;
    try {
      response = await fetchImpl(currentUrl, {
        method: "GET",
        redirect: "manual",
        ...(authHeader ? { headers: { Authorization: authHeader } } : {}),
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

/** Extracts transcript text from Gemini Interactions API response shapes. */
export function extractTranscriptText(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const obj = payload as Record<string, unknown>;

  if (typeof obj.output_text === "string" && obj.output_text.trim()) {
    return obj.output_text.trim();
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

  return null;
}

/** Calls `gemini-transcribe-1` on the Interactions API with inline base64 audio. */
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

  const model = env.GEMINI_TRANSCRIBE_MODEL?.trim() || DEFAULT_GEMINI_TRANSCRIBE_MODEL;
  const fetchImpl = options.fetchImpl ?? fetch;
  const base64Data = Buffer.from(audioBytes).toString("base64");

  let response: Response;
  try {
    response = await fetchImpl(GEMINI_INTERACTIONS_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        model,
        input: [
          {
            type: "audio",
            inline_data: {
              mime_type: normalizeAudioMimeType(mimeType),
              data: base64Data,
            },
          },
        ],
      }),
      signal: AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS),
    });
  } catch (error) {
    console.warn(
      "[voice-transcription] Gemini Transcribe request failed:",
      error instanceof Error ? error.name : "error",
    );
    return null;
  }

  if (!response.ok) {
    console.warn(`[voice-transcription] Gemini Transcribe HTTP ${response.status}`);
    return null;
  }

  const data = await response.json().catch(() => null);
  return extractTranscriptText(data);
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
  if (media.length === 0 || !env.GEMINI_API_KEY?.trim()) {
    return { media, changed: false };
  }

  let changed = false;
  const updated: MessageMediaRecord[] = [];

  for (const item of media) {
    const contentType = typeof item.contentType === "string" ? item.contentType : "";
    const url = typeof item.url === "string" ? item.url : "";
    const existingTranscript = typeof item.transcript === "string" ? item.transcript.trim() : "";

    if (!isAudioContentType(contentType) || !url || existingTranscript) {
      updated.push(item);
      continue;
    }

    const downloaded = await downloadAudioMedia(url, options);
    if (!downloaded) {
      updated.push(item);
      continue;
    }

    const transcript = await transcribeAudioWithGemini(
      downloaded.bytes,
      contentType || downloaded.mimeType,
      options,
    );
    if (transcript) {
      updated.push({ ...item, transcript });
      changed = true;
    } else {
      updated.push(item);
    }
  }

  return { media: updated, changed };
}
