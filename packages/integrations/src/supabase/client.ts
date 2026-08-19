import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { Database, SupabaseConfig } from "./types.js";

export type AppSupabaseClient = SupabaseClient<Database>;

export function createSupabaseClient(config: SupabaseConfig): AppSupabaseClient {
  return createClient<Database>(config.url, config.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export function createSupabaseAdminClient(config: SupabaseConfig): AppSupabaseClient {
  if (!config.serviceRoleKey) {
    throw new Error(
      "Supabase admin client requires SUPABASE_SERVICE_ROLE_KEY (server-side only).",
    );
  }

  return createClient<Database>(config.url, config.serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

/**
 * A client that acts AS the signed-in user.
 *
 * The publishable key alone identifies the project, not a person, so
 * `auth.uid()` is NULL and every RLS policy denies. Forwarding the caller's
 * access token is what makes `auth.uid()` resolve inside Postgres, so the
 * policies written in the migrations do the seller scoping automatically.
 *
 * This is the client API request handlers should use. `createSupabaseAdminClient`
 * bypasses RLS entirely and is for trusted server-side work only - using it for
 * a seller request would turn database-enforced isolation into a `where` clause
 * somebody has to remember.
 */
export function createSupabaseUserClient(
  config: SupabaseConfig,
  accessToken: string,
): AppSupabaseClient {
  return createClient<Database>(config.url, config.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    global: {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  });
}

export function createSupabaseBrowserClient(
  config: SupabaseConfig,
): AppSupabaseClient {
  return createClient<Database>(config.url, config.anonKey);
}
