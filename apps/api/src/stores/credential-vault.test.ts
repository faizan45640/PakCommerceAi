import { describe, expect, it, vi } from "vitest";

const rpc = vi.fn();

vi.mock("../lib/supabase.js", () => ({
  createApiSupabaseAdminClient: () => ({ rpc }),
}));

import {
  createStoreCredentialsSecret,
  deleteVaultSecret,
  readStoreCredentialsSecret,
  updateVaultSecret,
} from "./credential-vault.js";

describe("credential vault", () => {
  it("stores serialized credentials through the server-only create RPC", async () => {
    rpc.mockResolvedValueOnce({ data: "secret-id-1", error: null });
    const payload = {
      provider: "shopify" as const,
      credentials: { accessToken: "shpat_abc", apiVersion: "2025-01" },
    };

    await expect(createStoreCredentialsSecret(payload, "store:1:credentials")).resolves.toBe(
      "secret-id-1",
    );
    expect(rpc).toHaveBeenCalledWith("store_credential_secret_create", {
      p_secret: JSON.stringify(payload),
      p_name: "store:1:credentials",
    });
  });

  it("reads and parses credentials through the server-only read RPC", async () => {
    const payload = { provider: "mock" as const, credentials: { fixture: "pakistani_apparel" } };
    rpc.mockResolvedValueOnce({ data: JSON.stringify(payload), error: null });

    await expect(readStoreCredentialsSecret("secret-id-1")).resolves.toEqual(payload);
    expect(rpc).toHaveBeenCalledWith("store_credential_secret_read", { p_id: "secret-id-1" });
  });

  it("rejects missing or unreadable secret references", async () => {
    await expect(readStoreCredentialsSecret(null)).rejects.toMatchObject({ status: 404 });
    rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(readStoreCredentialsSecret("missing-id")).rejects.toMatchObject({ status: 404 });
  });

  it("updates and deletes secrets through server-only RPCs", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    await updateVaultSecret("secret-id-1", "updated", "store:1:webhook");
    expect(rpc).toHaveBeenCalledWith("store_credential_secret_update", {
      p_id: "secret-id-1",
      p_secret: "updated",
      p_name: "store:1:webhook",
    });

    await deleteVaultSecret("secret-id-1");
    expect(rpc).toHaveBeenCalledWith("store_credential_secret_delete", {
      p_id: "secret-id-1",
    });
  });

  it("surfaces Vault RPC errors", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "vault unavailable" } });
    await expect(createStoreCredentialsSecret({ provider: "mock", credentials: { fixture: "pakistani_apparel" } }, "name"))
      .rejects.toThrow("vault unavailable");
  });
});
