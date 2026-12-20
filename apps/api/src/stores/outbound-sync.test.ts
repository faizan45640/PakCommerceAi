import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
type Filter = { col: string; val: unknown };

const h = vi.hoisted(() => ({
  variants: [] as Row[],
  links: [] as Row[],
  stores: [] as Row[],
  updates: [] as Array<{ table: string; patch: Row; filters: Filter[] }>,
  inserts: [] as Array<{ table: string; rows: unknown }>,
  updateInventory: vi.fn(),
  readSecret: vi.fn(),
  admin: {} as Record<string, unknown>,
}));

vi.mock("../lib/supabase.js", () => ({
  createApiSupabaseAdminClient: () => h.admin,
}));
vi.mock("@pakcommerce/integrations/stores", () => ({
  createStoreConnector: () => ({ updateInventory: h.updateInventory }),
}));
vi.mock("./credential-vault.js", () => ({
  readStoreCredentialsSecret: h.readSecret,
}));
vi.mock("./connector-options.js", () => ({
  buildShopifyConnectorOptions: () => ({}),
}));
vi.mock("../queue/store-sync-queue.js", () => ({
  enqueuePushStockJob: vi.fn().mockResolvedValue({ queued: false, jobId: null }),
  enqueueProductEditJob: vi.fn().mockResolvedValue({ queued: false, jobId: null }),
}));

import { pushStockToStores } from "./outbound-sync.js";

function resolveRows(table: string, filters: Filter[]): Row[] {
  const matches = (row: Row) =>
    filters.every((filter) => {
      const value = row[filter.col];
      if (Array.isArray(filter.val)) return filter.val.includes(value);
      return value === filter.val;
    });

  if (table === "product_variants") return h.variants.filter(matches);
  if (table === "product_external_links") return h.links.filter(matches);
  if (table === "connected_stores") return h.stores.filter(matches);
  return [];
}

function makeQuery(table: string) {
  const filters: Filter[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const query: any = {
    select: () => query,
    eq: (col: string, val: unknown) => {
      filters.push({ col, val });
      return query;
    },
    in: (col: string, val: unknown) => {
      filters.push({ col, val });
      return query;
    },
    order: () => query,
    limit: () => query,
    update: (patch: Row) => {
      const record = { table, patch, filters };
      return {
        eq: (col: string, val: unknown) => {
          filters.push({ col, val });
          h.updates.push(record);
          return Promise.resolve({ data: null, error: null });
        },
      };
    },
    insert: (rows: unknown) => {
      h.inserts.push({ table, rows });
      return Promise.resolve({ data: null, error: null });
    },
    then: (resolve: (value: { data: Row[]; error: null }) => unknown) =>
      resolve({ data: resolveRows(table, filters), error: null }),
  };
  return query;
}

describe("pushStockToStores", () => {
  beforeEach(() => {
    h.updates = [];
    h.inserts = [];
    h.updateInventory.mockReset();
    h.readSecret.mockReset();
    h.readSecret.mockResolvedValue({ provider: "mock", credentials: {} });

    h.variants = [
      {
        id: "v1",
        workspace_id: "ws-1",
        title: "Default",
        track_inventory: true,
        quantity_on_hand: 10,
      },
    ];
    h.stores = ["s1", "s2", "s3", "s4"].map((id) => ({
      id,
      workspace_id: "ws-1",
      name: `Store ${id}`,
      store_url: `https://${id}.example.test`,
      provider: "mock",
      credentials_secret_id: `sec-${id}`,
      seller_id: "seller-1",
    }));

    const base = {
      workspace_id: "ws-1",
      variant_id: "v1",
      external_inventory_item_id: null,
      external_location_id: null,
      sync_enabled: true,
      conflict_external_qty: null,
    };
    h.links = [
      { ...base, id: "l1", store_id: "s1", external_product_id: "ep1", external_variant_id: "ev1" },
      {
        ...base,
        id: "l2",
        store_id: "s2",
        external_product_id: "ep2",
        external_variant_id: "ev2",
        conflict_external_qty: 4,
      },
      { ...base, id: "l3", store_id: "s3", external_product_id: "ep3", external_variant_id: "ev3" },
      { ...base, id: "l4", store_id: "s4", external_product_id: "ep4", external_variant_id: "ev4" },
    ];

    h.updateInventory.mockImplementation(async (input: { externalProductId: string }) => {
      if (input.externalProductId === "ep3") {
        throw new Error("store 3 unavailable");
      }
      return {};
    });

    h.admin.from = (table: string) => makeQuery(table);
  });

  it("returns failedStoreIds for failed stores only, skipping conflicts and excluded stores", async () => {
    const result = await pushStockToStores({
      workspaceId: "ws-1",
      variantIds: ["v1"],
      excludeStoreIds: ["s4"],
    });

    expect(result.updated).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.failedStoreIds).toEqual(["s3"]);

    const calledFor = h.updateInventory.mock.calls.map(
      (call) => (call[0] as { externalProductId: string }).externalProductId,
    );
    expect(calledFor).toEqual(["ep1", "ep3"]);
  });
});
