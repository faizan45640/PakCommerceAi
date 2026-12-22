import { createHash } from "node:crypto";

import { createApiSupabaseAdminClient } from "./supabase.js";

export const VOICE_NOTES_BUCKET = "voice-notes";
export const PRODUCT_IMAGES_BUCKET = "product-images";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
const IMAGE_DOWNLOAD_TIMEOUT_MS = 10_000;

export function isSupabaseStorageUrl(url: string, bucket?: string): boolean {
  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  if (!supabaseUrl) return false;
  try {
    const parsed = new URL(url);
    const base = new URL(supabaseUrl);
    if (parsed.origin.toLowerCase() !== base.origin.toLowerCase()) return false;
    const prefix = bucket
      ? `/storage/v1/object/public/${bucket}/`
      : "/storage/v1/object/public/";
    return parsed.pathname.startsWith(prefix);
  } catch {
    return false;
  }
}

export function audioExtensionForMime(mimeType: string): string {
  const base = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (base === "audio/mpeg" || base === "audio/mp3") return "mp3";
  if (base === "audio/mp4" || base === "audio/x-m4a") return "m4a";
  if (base === "audio/wav" || base === "audio/x-wav") return "wav";
  if (base === "audio/aac") return "aac";
  if (base === "audio/webm") return "webm";
  if (base === "audio/amr") return "amr";
  return "ogg";
}

export function imageExtensionForMime(mimeType: string): string {
  const base = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (base === "image/png") return "png";
  if (base === "image/webp") return "webp";
  if (base === "image/gif") return "gif";
  if (base === "image/avif") return "avif";
  return "jpg";
}

/**
 * Uploads raw bytes to a public Supabase Storage bucket via the service_role client
 * and returns the permanent HTTPS public URL, or `null` on failure (never throws).
 */
export async function uploadPublicAsset(
  bucket: string,
  objectPath: string,
  bytes: Uint8Array,
  contentType: string,
): Promise<string | null> {
  try {
    const admin = createApiSupabaseAdminClient();
    const { error } = await admin.storage.from(bucket).upload(objectPath, bytes, {
      contentType,
      upsert: true,
      cacheControl: "31536000",
    });
    if (error) {
      console.warn(`[storage] upload failed (${bucket}/${objectPath}):`, error.message);
      return null;
    }
    const { data } = admin.storage.from(bucket).getPublicUrl(objectPath);
    return data?.publicUrl || null;
  } catch (error) {
    console.warn(
      `[storage] upload exception (${bucket}/${objectPath}):`,
      error instanceof Error ? error.message : "error",
    );
    return null;
  }
}

/**
 * Persists an inbound WhatsApp voice note to the `voice-notes` bucket so playback
 * continues working permanently even after WAHA/Meta delete their temp file.
 */
export async function uploadVoiceNoteToStorage(
  workspaceId: string,
  messageId: string,
  index: number,
  bytes: Uint8Array,
  mimeType: string,
): Promise<string | null> {
  const baseMime = mimeType.split(";")[0]?.trim().toLowerCase() || "audio/ogg";
  const normalizedMime = baseMime === "audio/opus" ? "audio/ogg" : baseMime;
  const ext = audioExtensionForMime(normalizedMime);
  const objectPath = `${workspaceId}/${messageId}/${index}.${ext}`;
  return uploadPublicAsset(VOICE_NOTES_BUCKET, objectPath, bytes, normalizedMime);
}

/**
 * Mirrors an external product image URL (Shopify / WooCommerce) into Supabase
 * Storage's `product-images` bucket using a content-hash path so re-syncs are
 * idempotent and deduplicated. Returns the original `sourceUrl` on any failure.
 */
export async function mirrorExternalImageToStorage(
  workspaceId: string,
  productId: string,
  sourceUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const trimmed = sourceUrl.trim();
  if (!trimmed) return sourceUrl;
  if (isSupabaseStorageUrl(trimmed, PRODUCT_IMAGES_BUCKET)) return trimmed;

  try {
    const res = await fetchImpl(trimmed, {
      method: "GET",
      signal: AbortSignal.timeout(IMAGE_DOWNLOAD_TIMEOUT_MS),
    });
    if (!res.ok) return trimmed;

    const declaredLen = Number(res.headers.get("content-length") ?? "0");
    if (Number.isFinite(declaredLen) && declaredLen > MAX_IMAGE_BYTES) return trimmed;

    const contentType = (res.headers.get("content-type") ?? "image/jpeg").split(";")[0]!.trim().toLowerCase();
    if (!contentType.startsWith("image/")) return trimmed;

    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > MAX_IMAGE_BYTES) return trimmed;

    const hash = createHash("sha256").update(buf).digest("hex").slice(0, 16);
    const ext = imageExtensionForMime(contentType);
    const objectPath = `${workspaceId}/${productId}/${hash}.${ext}`;
    const publicUrl = await uploadPublicAsset(PRODUCT_IMAGES_BUCKET, objectPath, buf, contentType);
    return publicUrl ?? trimmed;
  } catch {
    return trimmed;
  }
}
