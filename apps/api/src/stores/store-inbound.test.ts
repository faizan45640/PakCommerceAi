import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  variant: null as { quantity_on_hand: number | null; track_inventory: boolean } | null,
  link: null as {
    id: string;
    sync_enabled: boolean;
    last_synced_qty: number | null;
    conflict_external_qty: number | null;
  } | null,
  updates: [] as Array<Record<string, unknown>>,
  setStoreStock: vi.fn(),
  notifyStockChanged: vi.fn(),
  admin: {} as Record<string, unknown>,
}));

vi.mock("../lib/supabase.js", () => ({
  createApiSupabaseAdminClient: () => h.admin,
}));
vi.mock("./store-stock.js", () => ({ setStoreStock: h.setStoreStock }));
vi.mock("./stock-events.js", () => ({ notifyStockChanged: h.notifyStockChanged }));

import { applyInboundStoreStock } from "./store-inbound.js";

function configureAdmin() {
  const variantMaybeSingle = vi.fn(async () => ({ data: h.variant, error: null }));
  const linkMaybeSingle = vi.fn(async () => ({ data: h.link, error: null }));
  const update = vi.fn((patch: Record<string, unknown>) => {
    h.updates.push(patch);
    return { eq: vi.fn(async () => ({ data: null, error: null })) };
  });

  h.admin.from = vi.fn((table: string) => {
    if (table === "product_variants") {
      return {
        select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: variantMaybeSingle }) }) }),
      };
    }
    if (table === "product_external_links") {
      return {
        select: () => ({ eq: () => ({ maybeSingle: linkMaybeSingle }) }),
        update,
      };
    }
    throw new Error(`Unexpected table: ${table}`);
  });
}

const baseInput = {
  linkId: "link-1",
  storeId: "store-1",
  workspaceId: "ws-1",
  sellerId: "seller-1",
  productId: "prod-1",
  variantId: "var-1",
  storeQty: 7,
  note: "Stock synced from Shopify",
};

describe("applyInboundStoreStock", () => {
  beforeEach(() => {
    h.updates = [];
    h.setStoreStock.mockReset();
    h.notifyStockChanged.mockReset();
    h.variant = { quantity_on_hand: 10, track_inventory: true };
    h.link = {
      id: "link-1",
      sync_enabled: true,
      last_synced_qty: 10,
      conflict_external_qty: null,
    };
    configureAdmin();
  });

  it("flags a conflict instead of hiding a stock_below_reserved failure", async () => {
    h.setStoreStock.mockResolvedValueOnce({ applied: false, reason: "stock_below_reserved" });

    const outcome = await applyInboundStoreStock(baseInput);

    expect(outcome).toBe("conflict");
    expect(h.updates).toHaveLength(1);
    expect(h.updates[0]).toMatchObject({ conflict_external_qty: 7 });
    expect(h.updates[0]).not.toHaveProperty("last_synced_qty");
    expect(h.notifyStockChanged).not.toHaveBeenCalled();
  });

  it("updates last_synced_qty and notifies other stores when applied", async () => {
    h.setStoreStock.mockResolvedValueOnce({ applied: true, reason: null });

    const outcome = await applyInboundStoreStock(baseInput);

    expect(outcome).toBe("applied");
    expect(h.updates).toHaveLength(1);
    expect(h.updates[0]).toMatchObject({
      conflict_external_qty: null,
      last_synced_qty: 7,
    });
    expect(h.notifyStockChanged).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws-1",
        variantIds: ["var-1"],
        excludeStoreIds: ["store-1"],
      }),
    );
  });
});
