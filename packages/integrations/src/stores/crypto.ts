import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

import type { StoreCredentials } from "./types.js";
import { StoreConnectorError } from "./types.js";

const ALGO = "aes-256-gcm";
const IV_BYTES = 12;

function deriveKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const raw = env.STORE_CREDENTIALS_KEY?.trim() || "";
  if (!raw) {
    throw new StoreConnectorError(
      "STORE_CREDENTIALS_KEY is not configured on the server.",
      "config_missing",
    );
  }
  return createHash("sha256").update(raw).digest();
}

/** Encrypts store credentials at rest using AES-256-GCM (`iv.tag.ciphertext` base64). */
export function encryptStoreCredentials(
  payload: StoreCredentials,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const key = deriveKey(env);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGO, key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString("base64"), tag.toString("base64"), encrypted.toString("base64")].join(".");
}

/** Decrypts credentials encrypted by `encryptStoreCredentials`. */
export function decryptStoreCredentials(
  encoded: string,
  env: NodeJS.ProcessEnv = process.env,
): StoreCredentials {
  const key = deriveKey(env);
  const parts = encoded.split(".");
  if (parts.length !== 3) {
    throw new StoreConnectorError("Stored credentials are malformed.", "invalid_response");
  }
  const [ivB64, tagB64, dataB64] = parts;
  const decipher = createDecipheriv(ALGO, key, Buffer.from(ivB64!, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64!, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64!, "base64")),
    decipher.final(),
  ]);
  return JSON.parse(decrypted.toString("utf8")) as StoreCredentials;
}

/** Encrypts an arbitrary secret string (e.g. per-store webhook secret) with AES-256-GCM. */
export function encryptSecretText(plaintext: string, env: NodeJS.ProcessEnv = process.env): string {
  const key = deriveKey(env);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(Buffer.from(plaintext, "utf8")), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString("base64"), tag.toString("base64"), encrypted.toString("base64")].join(".");
}

/** Decrypts a secret string encrypted by `encryptSecretText`. */
export function decryptSecretText(encoded: string, env: NodeJS.ProcessEnv = process.env): string {
  const key = deriveKey(env);
  const parts = encoded.split(".");
  if (parts.length !== 3) {
    throw new StoreConnectorError("Stored secret is malformed.", "invalid_response");
  }
  const [ivB64, tagB64, dataB64] = parts;
  const decipher = createDecipheriv(ALGO, key, Buffer.from(ivB64!, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64!, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64!, "base64")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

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
