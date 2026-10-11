/**
 * Tier 2 — tenant isolation for orders.
 *
 * An order holds a customer's name, phone number and address. It is the most
 * personal data in the system, and it is also a record of money owed. A seller
 * must not be able to read another seller's orders, attach lines to them, or
 * rewrite the history of their own.
 *
 * As in rls.itest.ts, every case checks the boundary from the outside - what a
 * seller can actually do - rather than inspecting policy definitions.
 *
 * Requires the local Supabase stack: `npx supabase start`.
 */

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asAnon,
  asUser,
  connect,
  createSeller,
  insertOrder,
  insertOrderItem,
  insertProduct,
  insertVariant,
  type Seller,
  withRollback,
} from "./testing/database.js";

let client: Client;

beforeAll(async () => {
  client = await connect();
});

afterAll(async () => {
  await client?.end();
});

/** A seller with a product, a variant, and a draft order holding one line. */
async function sellerWithOrder(label: string) {
  const seller: Seller = await createSeller(client, label);
  const productId = await insertProduct(client, seller, `${label}-kurta`);
  const variantId = await insertVariant(client, seller, productId, { sku: `${label}-1` });
  const orderId = await insertOrder(client, seller);
  const itemId = await insertOrderItem(client, seller, orderId, productId, variantId);

  return { seller, productId, variantId, orderId, itemId };
}

describe("orders isolation", () => {
  it("seller reads only their own orders", async () => {
    await withRollback(client, async () => {
      const alice = await sellerWithOrder("alice");
      await sellerWithOrder("bob");

      const rows = await asUser(client, alice.seller.userId, async () => {
        const result = await client.query<{ id: string }>(`select id from public.orders`);
        return result.rows;
      });

      expect(rows.map((row) => row.id)).toEqual([alice.orderId]);
    });
  });

  it("seller can create a draft order of their own", async () => {
    await withRollback(client, async () => {
      const alice = await sellerWithOrder("alice");

      const orderId = await asUser(client, alice.seller.userId, () =>
        insertOrder(client, alice.seller),
      );

      expect(orderId).toBeTruthy();
    });
  });

  it("seller cannot create an order for another seller", async () => {
    await withRollback(client, async () => {
      const alice = await sellerWithOrder("alice");
      const bob = await sellerWithOrder("bob");

      await expect(
        asUser(client, alice.seller.userId, () => insertOrder(client, bob.seller)),
      ).rejects.toThrow(/row-level security/i);
    });
  });

  it("seller cannot change another seller's order", async () => {
    await withRollback(client, async () => {
      const alice = await sellerWithOrder("alice");
      const bob = await sellerWithOrder("bob");

      const updated = await asUser(client, alice.seller.userId, async () => {
        const result = await client.query(
          `update public.orders set status = 'cancelled' where id = $1`,
          [bob.orderId],
        );
        return result.rowCount;
      });

      expect(updated).toBe(0);

      const { rows } = await client.query<{ status: string }>(
        `select status from public.orders where id = $1`,
        [bob.orderId],
      );
      expect(rows[0].status).toBe("draft");
    });
  });

  it("seller cannot reassign an order to another seller", async () => {
    await withRollback(client, async () => {
      const alice = await sellerWithOrder("alice");
      const bob = await sellerWithOrder("bob");

      await expect(
        asUser(client, alice.seller.userId, () =>
          client.query(
            `update public.orders set workspace_id = $1, seller_id = $2 where id = $3`,
            [bob.seller.workspaceId, bob.seller.sellerId, alice.orderId],
          ),
        ),
      ).rejects.toThrow(/row-level security/i);
    });
  });

  it("seller cannot delete an order, even their own", async () => {
    await withRollback(client, async () => {
      const alice = await sellerWithOrder("alice");

      // Orders are retired by cancelling. A deleted order takes the customer's
      // record and its whole history with it.
      await expect(
        asUser(client, alice.seller.userId, () =>
          client.query(`delete from public.orders where id = $1`, [alice.orderId]),
        ),
      ).rejects.toThrow(/permission denied/i);
    });
  });

  it("seller can move their own order through the lifecycle", async () => {
    await withRollback(client, async () => {
      const alice = await sellerWithOrder("alice");

      await asUser(client, alice.seller.userId, () =>
        client.query(`update public.orders set status = 'confirmed' where id = $1`, [
          alice.orderId,
        ]),
      );

      const { rows } = await client.query<{ to_status: string; performed_by: string }>(
        `select to_status, performed_by from public.order_status_history
         where order_id = $1 order by created_at desc limit 1`,
        [alice.orderId],
      );
      // The seller has no INSERT on the history table, yet the entry is there:
      // it is written for them, and names them.
      expect(rows[0]).toEqual({ to_status: "confirmed", performed_by: alice.seller.userId });
    });
  });
});

describe("order_items isolation", () => {
  it("seller reads only their own order lines", async () => {
    await withRollback(client, async () => {
      const alice = await sellerWithOrder("alice");
      await sellerWithOrder("bob");

      const rows = await asUser(client, alice.seller.userId, async () => {
        const result = await client.query<{ id: string }>(`select id from public.order_items`);
        return result.rows;
      });

      expect(rows.map((row) => row.id)).toEqual([alice.itemId]);
    });
  });

  it("seller can edit the lines of their own draft", async () => {
    await withRollback(client, async () => {
      const alice = await sellerWithOrder("alice");

      await asUser(client, alice.seller.userId, () =>
        client.query(`update public.order_items set quantity = 5 where id = $1`, [alice.itemId]),
      );

      const { rows } = await client.query<{ subtotal: number }>(
        `select subtotal_amount_minor::int as subtotal from public.orders where id = $1`,
        [alice.orderId],
      );
      expect(rows[0].subtotal).toBe(1250000);
    });
  });

  it("seller cannot add a line in another seller's name", async () => {
    await withRollback(client, async () => {
      const alice = await sellerWithOrder("alice");
      const bob = await sellerWithOrder("bob");

      // Her own order and her own variant, but the line claims to be Bob's.
      await expect(
        asUser(client, alice.seller.userId, () =>
          insertOrderItem(client, alice.seller, alice.orderId, alice.productId, alice.variantId, {
            sellerId: bob.seller.sellerId,
          }),
        ),
      ).rejects.toThrow(/row-level security/i);
    });
  });

  it("seller cannot attach a line to another seller's order", async () => {
    await withRollback(client, async () => {
      const alice = await sellerWithOrder("alice");
      const bob = await sellerWithOrder("bob");

      // Alice claims the line as hers, so the policy passes. Bob's order is
      // invisible to her, so there is no order for the line to join.
      await expect(
        asUser(client, alice.seller.userId, () =>
          insertOrderItem(client, alice.seller, bob.orderId, alice.productId, alice.variantId),
        ),
      ).rejects.toThrow(/order_not_found|order_items_order_fkey/);
    });
  });

  it("seller cannot remove another seller's order line", async () => {
    await withRollback(client, async () => {
      const alice = await sellerWithOrder("alice");
      const bob = await sellerWithOrder("bob");

      const deleted = await asUser(client, alice.seller.userId, async () => {
        const result = await client.query(`delete from public.order_items where id = $1`, [
          bob.itemId,
        ]);
        return result.rowCount;
      });

      expect(deleted).toBe(0);
    });
  });
});

describe("order_status_history isolation", () => {
  it("seller reads only their own history", async () => {
    await withRollback(client, async () => {
      const alice = await sellerWithOrder("alice");
      await sellerWithOrder("bob");

      const rows = await asUser(client, alice.seller.userId, async () => {
        const result = await client.query<{ order_id: string }>(
          `select order_id from public.order_status_history`,
        );
        return result.rows;
      });

      expect(rows.map((row) => row.order_id)).toEqual([alice.orderId]);
    });
  });

  it("seller cannot write a history entry by hand", async () => {
    await withRollback(client, async () => {
      const alice = await sellerWithOrder("alice");

      // History is written by the database when a status really changes. An
      // entry a seller could insert is an entry a seller could invent.
      await expect(
        asUser(client, alice.seller.userId, () =>
          client.query(
            `insert into public.order_status_history
               (order_id, workspace_id, seller_id, from_status, to_status)
             values ($1, $2, $3, 'draft', 'confirmed')`,
            [alice.orderId, alice.seller.workspaceId, alice.seller.sellerId],
          ),
        ),
      ).rejects.toThrow(/permission denied/i);
    });
  });

  it("seller cannot edit their own history", async () => {
    await withRollback(client, async () => {
      const alice = await sellerWithOrder("alice");

      await expect(
        asUser(client, alice.seller.userId, () =>
          client.query(`update public.order_status_history set note = 'tidied' where order_id = $1`, [
            alice.orderId,
          ]),
        ),
      ).rejects.toThrow(/permission denied/i);
    });
  });

  it("seller cannot delete their own history", async () => {
    await withRollback(client, async () => {
      const alice = await sellerWithOrder("alice");

      await expect(
        asUser(client, alice.seller.userId, () =>
          client.query(`delete from public.order_status_history where order_id = $1`, [
            alice.orderId,
          ]),
        ),
      ).rejects.toThrow(/permission denied/i);
    });
  });
});

describe("anonymous access", () => {
  it("anonymous role cannot read orders", async () => {
    await withRollback(client, async () => {
      await sellerWithOrder("alice");

      await expect(
        asAnon(client, () => client.query(`select id from public.orders`)),
      ).rejects.toThrow(/permission denied/i);
    });
  });

  it("anonymous role cannot read order lines", async () => {
    await withRollback(client, async () => {
      await sellerWithOrder("alice");

      await expect(
        asAnon(client, () => client.query(`select id from public.order_items`)),
      ).rejects.toThrow(/permission denied/i);
    });
  });

  it("anonymous role cannot read order history", async () => {
    await withRollback(client, async () => {
      await sellerWithOrder("alice");

      await expect(
        asAnon(client, () => client.query(`select id from public.order_status_history`)),
      ).rejects.toThrow(/permission denied/i);
    });
  });
});
