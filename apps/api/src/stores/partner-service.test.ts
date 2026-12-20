import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SellerContext } from "../middleware/seller-context.js";

type Row = Record<string, unknown>;
type Filter = { col: string; val: unknown };

const h = vi.hoisted(() => ({
  share: null as Row | null,
  workspace: null as Row | null,
  products: [] as Row[],
  variants: [] as Row[],
  images: [] as Row[],
  links: [] as Row[],
  accessLog: [] as Row[],
  createProduct: vi.fn(),
  publishProductToStore: vi.fn(),
  enqueueStockPush: vi.fn(),
  setStoreStock: vi.fn(),
  admin: {} as Record<string, unknown>,
}));

vi.mock("../lib/supabase.js", () => ({
  createApiSupabaseAdminClient: () => h.admin,
}));
vi.mock("../products/product-service.js", () => ({ createProduct: h.createProduct }));
vi.mock("./channel-control-service.js", () => ({
  publishProductToStore: h.publishProductToStore,
}));
vi.mock("./outbound-sync.js", () => ({ enqueueStockPush: h.enqueueStockPush }));
vi.mock("./store-stock.js", () => ({ setStoreStock: h.setStoreStock }));

import { importPartnerProduct } from "./partner-service.js";

function resolveRows(table: string, filters: Filter[]): Row[] {
  const matches = (row: Row) =>
    filters.every((filter) => {
      const value = row[filter.col];
      if (Array.isArray(filter.val)) return filter.val.includes(value);
      return value === filter.val;
    });

  switch (table) {
    case "partner_catalog_shares":
      return h.share ? [h.share].filter(matches) : [];
    case "workspaces":
      return h.workspace ? [h.workspace].filter(matches) : [];
    case "products":
      return h.products.filter(matches);
    case "product_variants":
      return h.variants.filter(matches);
    case "product_images":
      return h.images.filter(matches);
    case "partner_catalog_links":
      return h.links.filter(matches);
    case "partner_access_log":
      return h.accessLog.filter(matches);
    default:
      return [];
  }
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
    is: (col: string, val: unknown) => {
      filters.push({ col, val });
      return query;
    },
    in: (col: string, val: unknown) => {
      filters.push({ col, val });
      return query;
    },
    gte: (col: string, val: unknown) => {
      filters.push({ col, val });
      return query;
    },
    order: () => query,
    contains: () => query,
    maybeSingle: async () => ({ data: resolveRows(table, filters)[0] ?? null, error: null }),
    single: async () => ({ data: resolveRows(table, filters)[0] ?? null, error: null }),
    limit: async () => ({ data: resolveRows(table, filters), error: null }),
    insert: async (rows: Row | Row[]) => {
      const list = Array.isArray(rows) ? rows : [rows];
      if (table === "partner_catalog_links") h.links.push(...list);
      if (table === "partner_access_log") h.accessLog.push(...list);
      return { data: null, error: null };
    },
    then: (resolve: (value: { data: Row[]; error: null }) => unknown) =>
      resolve({ data: resolveRows(table, filters), error: null }),
  };
  return query;
}

const productA = {
  id: "prod-a",
  workspace_id: "ws-owner",
  title: "Product A",
  description: null,
  status: "active",
  tags: [],
  category_ids: ["cat-1"],
};
const productB = {
  id: "prod-b",
  workspace_id: "ws-owner",
  title: "Product B",
  description: null,
  status: "active",
  tags: [],
  category_ids: ["cat-1"],
};

function makeAuth(): SellerContext {
  return { sellerId: "seller-partner", db: h.admin } as unknown as SellerContext;
}

describe("importPartnerProduct", () => {
  beforeEach(() => {
    h.share = {
      id: "share-1",
      owner_workspace_id: "ws-owner",
      owner_seller_id: "seller-owner",
      partner_email: "partner@example.com",
      permission: "auto_sync",
      category_id: "cat-1",
      product_id: null,
      revoked_at: null,
    };
    h.workspace = { id: "ws-partner" };
    h.products = [productA, productB];
    h.variants = [
      {
        id: "a-v1",
        product_id: "prod-a",
        title: "Default",
        sku: "A1",
        price_amount_minor: 100,
        compare_at_price_amount_minor: null,
        quantity_on_hand: 5,
        track_inventory: true,
        position: 0,
      },
      {
        id: "b-v1",
        product_id: "prod-b",
        title: "Default",
        sku: "B1",
        price_amount_minor: 200,
        compare_at_price_amount_minor: null,
        quantity_on_hand: 3,
        track_inventory: true,
        position: 0,
      },
    ];
    h.images = [];
    h.links = [];
    h.accessLog = [];
    h.createProduct.mockReset();
    h.createProduct.mockImplementation(async (_auth: unknown, input: { title: string; variants: unknown[] }) => ({
      id: `partner-${input.title}`,
      variants: input.variants.map((_: unknown, index: number) => ({
        id: `partner-var-${input.title}-${index}`,
      })),
    }));
    h.publishProductToStore.mockReset();
    h.enqueueStockPush.mockReset();
    h.setStoreStock.mockReset();

    h.admin.from = (table: string) => makeQuery(table);
    h.admin.auth = {
      admin: {
        getUserById: async () => ({
          data: { user: { email: "partner@example.com" } },
          error: null,
        }),
      },
    };
  });

  it("rejects importing from a view_only share", async () => {
    h.share = { ...h.share, permission: "view_only" };

    await expect(
      importPartnerProduct(makeAuth(), {
        workspaceId: "ws-partner",
        shareId: "share-1",
        productId: "prod-a",
      }),
    ).rejects.toThrow(/view-only/i);
    expect(h.createProduct).not.toHaveBeenCalled();
  });

  it("imports two different products from the same category share", async () => {
    const first = await importPartnerProduct(makeAuth(), {
      workspaceId: "ws-partner",
      shareId: "share-1",
      productId: "prod-a",
    });
    expect(first.created).toBe(true);

    const second = await importPartnerProduct(makeAuth(), {
      workspaceId: "ws-partner",
      shareId: "share-1",
      productId: "prod-b",
    });
    expect(second.created).toBe(true);
    expect(second.partnerProductId).not.toBe(first.partnerProductId);
    expect(h.links.filter((link) => link.owner_product_id === "prod-a")).toHaveLength(1);
    expect(h.links.filter((link) => link.owner_product_id === "prod-b")).toHaveLength(1);
  });
});
