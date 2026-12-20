import type { StoreCredentials } from "@pakcommerce/integrations/stores";

import { NotFoundError } from "../lib/http-errors.js";
import { createApiSupabaseAdminClient } from "../lib/supabase.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function untyped(client: unknown): any {
  return client;
}

export async function createVaultSecret(plaintext: string, name: string): Promise<string> {
  const admin = createApiSupabaseAdminClient();
  const { data, error } = await untyped(admin).rpc("store_credential_secret_create", {
    p_secret: plaintext,
    p_name: name,
  });
  if (error) throw new Error(error.message, { cause: error });
  if (typeof data !== "string" || !data) {
    throw new Error("Supabase Vault did not return a secret id.");
  }
  return data;
}

export async function readVaultSecretOrNull(
  secretId: string | null | undefined,
): Promise<string | null> {
  if (!secretId) return null;
  const admin = createApiSupabaseAdminClient();
  const { data, error } = await untyped(admin).rpc("store_credential_secret_read", {
    p_id: secretId,
  });
  if (error) throw new Error(error.message, { cause: error });
  return typeof data === "string" ? data : null;
}

export async function readVaultSecret(secretId: string | null | undefined): Promise<string> {
  if (!secretId) throw new NotFoundError("Store credentials not found.");
  const secret = await readVaultSecretOrNull(secretId);
  if (secret === null) throw new NotFoundError("Store credentials not found.");
  return secret;
}

export async function updateVaultSecret(
  secretId: string,
  plaintext: string,
  name: string,
): Promise<void> {
  const admin = createApiSupabaseAdminClient();
  const { error } = await untyped(admin).rpc("store_credential_secret_update", {
    p_id: secretId,
    p_secret: plaintext,
    p_name: name,
  });
  if (error) throw new Error(error.message, { cause: error });
}

export async function deleteVaultSecret(secretId: string | null | undefined): Promise<void> {
  if (!secretId) return;
  const admin = createApiSupabaseAdminClient();
  const { error } = await untyped(admin).rpc("store_credential_secret_delete", {
    p_id: secretId,
  });
  if (error) throw new Error(error.message, { cause: error });
}

export async function createStoreCredentialsSecret(
  payload: StoreCredentials,
  name: string,
): Promise<string> {
  return createVaultSecret(JSON.stringify(payload), name);
}

export async function readStoreCredentialsSecret(
  secretId: string | null | undefined,
): Promise<StoreCredentials> {
  const raw = await readVaultSecret(secretId);
  try {
    return JSON.parse(raw) as StoreCredentials;
  } catch {
    throw new Error("Stored credentials are malformed.");
  }
}

export async function updateStoreCredentialsSecret(
  secretId: string,
  payload: StoreCredentials,
  name: string,
): Promise<void> {
  await updateVaultSecret(secretId, JSON.stringify(payload), name);
}
