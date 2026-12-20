import { randomUUID } from "node:crypto";

import {
  buildCredentialHint,
  type CreateStoreConnectorOptions,
  type StoreCredentials,
} from "@pakcommerce/integrations/stores";

import { createApiSupabaseAdminClient } from "../lib/supabase.js";
import {
  createStoreCredentialsSecret,
  deleteVaultSecret,
  updateStoreCredentialsSecret,
} from "./credential-vault.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function untyped(client: unknown): any {
  return client;
}

/** Provides Shopify 2026 expiring-token refresh wiring that persists rotated tokens in Supabase Vault. */
export function buildShopifyConnectorOptions(
  storeId: string,
  workspaceId: string,
): CreateStoreConnectorOptions {
  const clientId = process.env.SHOPIFY_CLIENT_ID?.trim() || "";
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET?.trim() || "";
  if (!clientId || !clientSecret) return {};

  return {
    shopify: {
      oauthConfig: { clientId, clientSecret },
      onCredentialsRefreshed: async (nextCredentials) => {
        const nextPayload: StoreCredentials = { provider: "shopify", credentials: nextCredentials };
        const admin = createApiSupabaseAdminClient();
        const secretName = `store:${workspaceId}:shopify:${randomUUID()}:credentials`;
        const { data: existing, error: existingErr } = await untyped(admin)
          .from("connected_stores")
          .select("credentials_secret_id")
          .eq("id", storeId)
          .eq("workspace_id", workspaceId)
          .maybeSingle();
        if (existingErr) throw new Error(existingErr.message, { cause: existingErr });

        const existingSecretId = (existing?.credentials_secret_id as string | null | undefined) ?? null;
        let secretId = existingSecretId;
        let createdSecret = false;
        if (secretId) {
          await updateStoreCredentialsSecret(secretId, nextPayload, secretName);
        } else {
          secretId = await createStoreCredentialsSecret(nextPayload, secretName);
          createdSecret = true;
        }

        const { error } = await untyped(admin)
          .from("connected_stores")
          .update({
            credentials_secret_id: secretId,
            credential_hint: buildCredentialHint(nextPayload),
            updated_at: new Date().toISOString(),
          })
          .eq("id", storeId)
          .eq("workspace_id", workspaceId);
        if (error) {
          if (createdSecret) await deleteVaultSecret(secretId).catch(() => undefined);
          throw new Error(error.message, { cause: error });
        }
      },
    },
  };
}
