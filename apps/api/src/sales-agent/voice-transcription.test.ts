import { describe, expect, it, vi } from "vitest";

import {
  downloadAudioMedia,
  extractTranscriptText,
  isAudioContentType,
  normalizeAudioMimeType,
  transcribeAudioWithGemini,
  transcribeMessageMedia,
} from "./voice-transcription.js";

describe("voice-transcription", () => {
  it("detects and normalizes audio MIME types", () => {
    expect(isAudioContentType("audio/ogg; codecs=opus")).toBe(true);
    expect(isAudioContentType("audio/mpeg")).toBe(true);
    expect(isAudioContentType("image/jpeg")).toBe(false);
    expect(isAudioContentType(undefined)).toBe(false);

    expect(normalizeAudioMimeType("audio/ogg; codecs=opus")).toBe("audio/ogg");
    expect(normalizeAudioMimeType("audio/opus")).toBe("audio/ogg");
    expect(normalizeAudioMimeType("audio/mp4")).toBe("audio/mp4");
  });

  it("extracts transcript text from Gemini Interactions response shapes", () => {
    expect(extractTranscriptText({ output_text: "  Do medium kurta chahiye  " })).toBe(
      "Do medium kurta chahiye",
    );
    expect(
      extractTranscriptText({
        outputs: [{ content: [{ text: "First line" }, { text: "Second line" }] }],
      }),
    ).toBe("First line\nSecond line");
    expect(extractTranscriptText({})).toBeNull();
  });

  it("attaches Twilio Basic auth only on twilio.com and strips it on cross-origin redirects", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "https://media.twiliocdn.example/audio.ogg" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "content-type": "audio/ogg; codecs=opus" },
        }),
      );

    const result = await downloadAudioMedia("https://api.twilio.com/2010-04-01/media/1", {
      env: { TWILIO_ACCOUNT_SID: "AC123", TWILIO_AUTH_TOKEN: "secret" },
      fetchImpl: fetchMock,
    });

    expect(result).not.toBeNull();
    expect(result?.mimeType).toBe("audio/ogg");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstHeaders = (fetchMock.mock.calls[0]?.[1]?.headers ?? {}) as Record<string, string>;
    const secondHeaders = (fetchMock.mock.calls[1]?.[1]?.headers ?? {}) as Record<string, string>;
    expect(firstHeaders.Authorization).toMatch(/^Basic /);
    expect(secondHeaders.Authorization).toBeUndefined();
  });

  it("attaches X-Api-Key for WAHA origin and Bearer token for Meta hosts only", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "content-type": "audio/ogg" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(new Uint8Array([4, 5, 6]), {
          status: 200,
          headers: { "content-type": "audio/ogg" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(new Uint8Array([7, 8, 9]), {
          status: 200,
          headers: { "content-type": "audio/ogg" },
        }),
      );

    const env = {
      WAHA_BASE_URL: "https://waha.example.com",
      WAHA_API_KEY: "waha-secret",
      WHATSAPP_ACCESS_TOKEN: "meta-token",
    };

    await downloadAudioMedia("https://waha.example.com/api/files/voice.ogg", { env, fetchImpl: fetchMock });
    await downloadAudioMedia("https://lookaside.fbsbx.com/whatsapp_business/attachments/1", {
      env,
      fetchImpl: fetchMock,
    });
    await downloadAudioMedia("https://untrusted.example.org/audio.ogg", { env, fetchImpl: fetchMock });

    const wahaHeaders = (fetchMock.mock.calls[0]?.[1]?.headers ?? {}) as Record<string, string>;
    const metaHeaders = (fetchMock.mock.calls[1]?.[1]?.headers ?? {}) as Record<string, string>;
    const otherHeaders = (fetchMock.mock.calls[2]?.[1]?.headers ?? {}) as Record<string, string>;

    expect(wahaHeaders["X-Api-Key"]).toBe("waha-secret");
    expect(metaHeaders.Authorization).toBe("Bearer meta-token");
    expect(otherHeaders["X-Api-Key"]).toBeUndefined();
    expect(otherHeaders.Authorization).toBeUndefined();
  });

  it("calls gemini-3.8-flash on v1beta/interactions with prompt and inline audio data", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ output_text: "Pink shalwar kameez medium" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const transcript = await transcribeAudioWithGemini(new Uint8Array([10, 20, 30]), "audio/ogg; codecs=opus", {
      env: { GEMINI_API_KEY: "test-key" },
      fetchImpl: fetchMock,
    });

    expect(transcript).toBe("Pink shalwar kameez medium");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    expect((init?.headers as Record<string, string>)["x-goog-api-key"]).toBe("test-key");
    const parsed = JSON.parse(String(init?.body));
    expect(parsed.model).toBe("gemini-3.8-flash");
    expect(parsed.input[0].type).toBe("text");
    expect(parsed.input[0].text).toContain("Urdu");
    expect(parsed.input[1].type).toBe("audio");
    expect(parsed.input[1].mime_type).toBe("audio/ogg");
    expect(typeof parsed.input[1].data).toBe("string");
  });

  it("skips transcription when GEMINI_API_KEY is unset or transcript already exists", async () => {
    const fetchMock = vi.fn<typeof fetch>();

    const noKey = await transcribeMessageMedia(
      [{ url: "https://example.com/a.ogg", contentType: "audio/ogg" }],
      { env: {}, fetchImpl: fetchMock },
    );
    expect(noKey.changed).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();

    const alreadyDone = await transcribeMessageMedia(
      [{ url: "https://example.com/a.ogg", contentType: "audio/ogg", transcript: "already here" }],
      { env: { GEMINI_API_KEY: "test-key" }, fetchImpl: fetchMock },
    );
    expect(alreadyDone.changed).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
