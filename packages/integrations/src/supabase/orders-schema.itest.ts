/**
 * Tier 2 — schema conformance for orders.
 *
 * The order contract (packages/shared/src/orders) defines a lifecycle: which
 * status may follow which, what a confirmed order must carry, and that every
 * change of status leaves a permanent record. These tests fail the moment
 * storage stops agreeing with it - and check that the rules hold for a direct
 * SQL write, not only for a caller that goes through the API.
 *
 * Requires the local Supabase stack: `npx supabase start`.
 */

import {
  canTransition,
  orderChannelValues,
  orderPaymentMethodValues,
  orderStatusValues,
} from "@pakcommerce/shared";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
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

async function columnsOf(table: string): Promise<string[]> {
  const { rows } = await client.query<{ column_name: string }>(
    `select column_name from information_schema.columns
     where table_schema = 'public' and table_name = $1
     order by column_name`,
    [table],
  );

  return rows.map((row) => row.column_name);
}

async function enumValues(name: string): Promise<string[]> {
  const { rows } = await client.query<{ value: string }>(
    `select e.enumlabel as value
     from pg_type t
     join pg_enum e on e.enumtypid = t.oid
     where t.typname = $1
     order by e.enumsortorder`,
    [name],
  );

  return rows.map((row) => row.value);
}

/** A seller with a product, a variant, and a draft order holding one line. */
async function sellerWithDraft(label: string, order: Record<string, unknown> = {}) {
  const seller: Seller = await createSeller(client, label);
  const productId = await insertProduct(client, seller, `${label}-kurta`);
  const variantId = await insertVariant(client, seller, productId, { sku: `${label}-1` });
  const orderId = await insertOrder(client, seller, order);
  const itemId = await insertOrderItem(client, seller, orderId, productId, variantId);

  return { seller, productId, variantId, orderId, itemId };
}

async function setStatus(orderId: string, status: string) {
  await client.query(`update public.orders set status = $2::public.order_status where id = $1`, [
    orderId,
    status,
  ]);
}

async function orderRow(orderId: string) {
  const { rows } = await client.query(
    `select status, subtotal_amount_minor::int as subtotal, shipping_fee_amount_minor as shipping,
            total_amount_minor::int as total, confirmed_at, cancelled_at
     from public.orders where id = $1`,
    [orderId],
  );

  return rows[0] as {
    status: string;
    subtotal: number;
    shipping: number;
    total: number;
    confirmed_at: Date | null;
    cancelled_at: Date | null;
  };
}

async function historyOf(orderId: string) {
  const { rows } = await client.query<{
    from_status: string | null;
    to_status: string;
    performed_by: string | null;
    note: string | null;
  }>(
    `select from_status, to_status, performed_by, note
     from public.order_status_history where order_id = $1 order by created_at`,
    [orderId],
  );

  return rows;
}

describe("table shape", () => {
  it("orders table exists with contract columns", async () => {
    expect(await columnsOf("orders")).toEqual(
      [
        "cancelled_at",
        "channel",
        "confirmed_at",
        "created_at",
        "currency",
        "customer_address_line",
        "customer_city",
        "customer_email",
        "customer_name",
        "customer_phone",
        "id",
        "note",
        "payment_method",
        "seller_id",
        "shipping_fee_amount_minor",
        "status",
        "subtotal_amount_minor",
        "total_amount_minor",
        "updated_at",
        "workspace_id",
      ].sort(),
    );
  });

  it("order_items table exists with contract columns", async () => {
    expect(await columnsOf("order_items")).toEqual(
      [
        "created_at",
        "id",
        "line_total_amount_minor",
        "order_id",
        "product_id",
        "quantity",
        "seller_id",
        "sku",
        "title",
        "unit_price_amount_minor",
        "updated_at",
        "variant_id",
        "variant_title",
        "workspace_id",
      ].sort(),
    );
  });

  it("order_status_history table exists with contract columns", async () => {
    expect(await columnsOf("order_status_history")).toEqual(
      [
        "created_at",
        "from_status",
        "id",
        "note",
        "order_id",
        "performed_by",
        "seller_id",
        "to_status",
        "workspace_id",
      ].sort(),
    );
  });
});

describe("enums match the shared contract", () => {
  it("order status enum matches the contract", async () => {
    expect(await enumValues("order_status")).toEqual([...orderStatusValues]);
  });

  it("order channel enum matches the contract", async () => {
    expect(await enumValues("order_channel")).toEqual([...orderChannelValues]);
  });

  it("order payment method enum matches the contract", async () => {
    expect(await enumValues("order_payment_method")).toEqual([...orderPaymentMethodValues]);
  });

  it("the transition table matches the contract for every pair of statuses", async () => {
    const { rows } = await client.query<{ from: string; to: string; allowed: boolean }>(
      `select f::text as "from", t::text as "to",
              public.order_status_transition_allowed(f, t) as allowed
       from unnest(enum_range(null::public.order_status)) f
       cross join unnest(enum_range(null::public.order_status)) t`,
    );

    // All 36 pairs, so a rule added on one side only cannot hide.
    expect(rows).toHaveLength(orderStatusValues.length ** 2);
    for (const row of rows) {
      expect(`${row.from}->${row.to}:${row.allowed}`).toBe(
        `${row.from}->${row.to}:${canTransition(row.from as never, row.to as never)}`,
      );
    }
  });
});

describe("orders constraints", () => {
  it("order rejects a blank customer name", async () => {
    await withRollback(client, async () => {
      const seller = await createSeller(client, "blank-name");

      await expect(insertOrder(client, seller, { customerName: "   " })).rejects.toThrow(
        /orders_customer_name_not_blank/,
      );
    });
  });

  it("order rejects a phone number too short to dial", async () => {
    await withRollback(client, async () => {
      const seller = await createSeller(client, "short-phone");

      await expect(insertOrder(client, seller, { customerPhone: "0300" })).rejects.toThrow(
        /orders_customer_phone_length/,
      );
    });
  });

  it("order rejects a negative shipping fee", async () => {
    await withRollback(client, async () => {
      const seller = await createSeller(client, "neg-shipping");

      await expect(insertOrder(client, seller, { shippingFee: -1 })).rejects.toThrow(
        /orders_shipping_fee_non_negative/,
      );
    });
  });

  it("order rejects a note over 1000 characters", async () => {
    await withRollback(client, async () => {
      const seller = await createSeller(client, "long-note");

      await expect(insertOrder(client, seller, { note: "x".repeat(1001) })).rejects.toThrow(
        /orders_note_max_length/,
      );
    });
  });

  it("order rejects a workspace and seller that do not match", async () => {
    await withRollback(client, async () => {
      const owner = await createSeller(client, "order-owner");
      const other = await createSeller(client, "order-other");

      await expect(insertOrder(client, owner, { sellerId: other.sellerId })).rejects.toThrow(
        /orders_workspace_seller_fkey/,
      );
    });
  });

  it("order defaults to a manual cash-on-delivery draft in PKR", async () => {
    await withRollback(client, async () => {
      const seller = await createSeller(client, "defaults");

      const { rows } = await client.query(
        `insert into public.orders
           (workspace_id, seller_id, customer_name, customer_phone, customer_city)
         values ($1, $2, 'Ayesha Khan', '03001234567', 'Lahore')
         returning status, channel, payment_method, currency, shipping_fee_amount_minor as shipping`,
        [seller.workspaceId, seller.sellerId],
      );

      expect(rows[0]).toEqual({
        status: "draft",
        channel: "manual",
        payment_method: "cod",
        currency: "PKR",
        shipping: 0,
      });
    });
  });

  it("order must start as a draft", async () => {
    await withRollback(client, async () => {
      const seller = await createSeller(client, "not-draft");

      // Confirming is the stock event. An order born confirmed would skip it.
      await expect(insertOrder(client, seller, { status: "confirmed" })).rejects.toThrow(
        /order_must_start_as_draft/,
      );
    });
  });
});

describe("order_items constraints", () => {
  it("item rejects a quantity of zero", async () => {
    await withRollback(client, async () => {
      const { seller, orderId, productId, variantId } = await sellerWithDraft("zero-qty");

      await expect(
        insertOrderItem(client, seller, orderId, productId, variantId, { quantity: 0 }),
      ).rejects.toThrow(/order_items_quantity_positive/);
    });
  });

  it("item rejects a negative unit price", async () => {
    await withRollback(client, async () => {
      const { seller, orderId, productId, variantId } = await sellerWithDraft("neg-price");

      await expect(
        insertOrderItem(client, seller, orderId, productId, variantId, { unitPrice: -1 }),
      ).rejects.toThrow(/order_items_unit_price_non_negative/);
    });
  });

  it("item rejects a blank title", async () => {
    await withRollback(client, async () => {
      const { seller, orderId, productId, variantId } = await sellerWithDraft("blank-title");

      await expect(
        insertOrderItem(client, seller, orderId, productId, variantId, { title: "  " }),
      ).rejects.toThrow(/order_items_title_not_blank/);
    });
  });

  it("line total is quantity times unit price", async () => {
    await withRollback(client, async () => {
      const { itemId } = await sellerWithDraft("line-total");

      const { rows } = await client.query<{ line_total: number }>(
        `select line_total_amount_minor::int as line_total from public.order_items where id = $1`,
        [itemId],
      );

      expect(rows[0].line_total).toBe(500000);
    });
  });

  it("line total cannot be written directly", async () => {
    await withRollback(client, async () => {
      const { itemId } = await sellerWithDraft("line-total-write");

      await expect(
        client.query(`update public.order_items set line_total_amount_minor = 1 where id = $1`, [
          itemId,
        ]),
      ).rejects.toThrow(/can only be updated to DEFAULT/i);
    });
  });

  it("item rejects a variant that belongs to a different product", async () => {
    await withRollback(client, async () => {
      const { seller, orderId, variantId } = await sellerWithDraft("wrong-product");
      const shalwar = await insertProduct(client, seller, "shalwar");

      await insertOrderItem(client, seller, orderId, shalwar, variantId);

      // Checked at commit rather than on the insert; this is that check.
      await expect(client.query(`set constraints all immediate`)).rejects.toThrow(
        /order_items_variant_fkey/,
      );
    });
  });

  it("item rejects an order from a different workspace", async () => {
    await withRollback(client, async () => {
      const mine = await sellerWithDraft("item-owner");
      const theirs = await sellerWithDraft("item-other");

      await expect(
        insertOrderItem(client, mine.seller, theirs.orderId, mine.productId, mine.variantId),
      ).rejects.toThrow(/order_items_order_fkey/);
    });
  });

  it("order refuses more than 200 lines", async () => {
    await withRollback(client, async () => {
      const { seller, orderId, productId, variantId } = await sellerWithDraft("too-many");

      // One line exists already; 199 more reaches the contract's limit of 200.
      await client.query(
        `insert into public.order_items
           (order_id, workspace_id, seller_id, product_id, variant_id, title, quantity,
            unit_price_amount_minor)
         select $1, $2, $3, $4, $5, 'Lawn Kurta', 1, 100
         from generate_series(1, 199)`,
        [orderId, seller.workspaceId, seller.sellerId, productId, variantId],
      );

      await expect(
        insertOrderItem(client, seller, orderId, productId, variantId),
      ).rejects.toThrow(/order_too_many_items/);
    });
  });
});

describe("order totals are derived", () => {
  it("subtotal follows the items as they are added, changed and removed", async () => {
    await withRollback(client, async () => {
      const { seller, orderId, productId, variantId, itemId } = await sellerWithDraft("totals");

      expect((await orderRow(orderId)).subtotal).toBe(500000);

      const second = await insertOrderItem(client, seller, orderId, productId, variantId, {
        quantity: 1,
        unitPrice: 100000,
      });
      expect((await orderRow(orderId)).subtotal).toBe(600000);

      await client.query(`update public.order_items set quantity = 3 where id = $1`, [itemId]);
      expect((await orderRow(orderId)).subtotal).toBe(850000);

      await client.query(`delete from public.order_items where id = $1`, [second]);
      expect((await orderRow(orderId)).subtotal).toBe(750000);
    });
  });

  it("total is subtotal plus shipping fee", async () => {
    await withRollback(client, async () => {
      const { orderId } = await sellerWithDraft("total", { shippingFee: 25000 });

      expect(await orderRow(orderId)).toMatchObject({
        subtotal: 500000,
        shipping: 25000,
        total: 525000,
      });
    });
  });

  it("subtotal cannot be set to something the items do not add up to", async () => {
    await withRollback(client, async () => {
      const { orderId } = await sellerWithDraft("subtotal-write");

      // Not an error: the written value is simply replaced by the real sum, so
      // the stored subtotal can never disagree with the lines.
      await client.query(`update public.orders set subtotal_amount_minor = 1 where id = $1`, [
        orderId,
      ]);

      expect((await orderRow(orderId)).subtotal).toBe(500000);
    });
  });

  it("total cannot be written directly", async () => {
    await withRollback(client, async () => {
      const { orderId } = await sellerWithDraft("total-write");

      await expect(
        client.query(`update public.orders set total_amount_minor = 1 where id = $1`, [orderId]),
      ).rejects.toThrow(/can only be updated to DEFAULT/i);
    });
  });
});

describe("order lifecycle", () => {
  it("confirming a draft stamps confirmed_at", async () => {
    await withRollback(client, async () => {
      const { orderId } = await sellerWithDraft("confirm");

      await setStatus(orderId, "confirmed");

      const order = await orderRow(orderId);
      expect(order.status).toBe("confirmed");
      expect(order.confirmed_at).not.toBeNull();
    });
  });

  it("a draft never carries a confirmed_at", async () => {
    await withRollback(client, async () => {
      const { orderId } = await sellerWithDraft("draft-stamp");

      await expect(
        client.query(`update public.orders set confirmed_at = now() where id = $1`, [orderId]),
      ).rejects.toThrow(/orders_draft_not_confirmed/);
    });
  });

  it("an order cannot be confirmed without a delivery address", async () => {
    await withRollback(client, async () => {
      const { orderId } = await sellerWithDraft("no-address", { addressLine: null });

      // A courier cannot deliver to nowhere. Optional on a draft, required here.
      await expect(setStatus(orderId, "confirmed")).rejects.toThrow(
        /orders_confirmed_path_complete/,
      );
    });
  });

  it("an order cannot be confirmed with no items", async () => {
    await withRollback(client, async () => {
      const seller = await createSeller(client, "no-items");
      const orderId = await insertOrder(client, seller);

      await expect(setStatus(orderId, "confirmed")).rejects.toThrow(/order_has_no_items/);
    });
  });

  it("rejects a jump that skips a step", async () => {
    await withRollback(client, async () => {
      const { orderId } = await sellerWithDraft("jump");

      await expect(setStatus(orderId, "shipped")).rejects.toThrow(/order_illegal_transition/);
    });
  });

  it("rejects leaving a terminal status", async () => {
    await withRollback(client, async () => {
      const { orderId } = await sellerWithDraft("terminal");
      await setStatus(orderId, "cancelled");

      await expect(setStatus(orderId, "confirmed")).rejects.toThrow(/order_illegal_transition/);
    });
  });

  it("rejects going back to draft", async () => {
    await withRollback(client, async () => {
      const { orderId } = await sellerWithDraft("back-to-draft");
      await setStatus(orderId, "confirmed");

      await expect(setStatus(orderId, "draft")).rejects.toThrow(/order_illegal_transition/);
    });
  });

  it("cancelling stamps cancelled_at and keeps the confirmation stamp", async () => {
    await withRollback(client, async () => {
      const { orderId } = await sellerWithDraft("cancel");
      await setStatus(orderId, "confirmed");

      await setStatus(orderId, "cancelled");

      const order = await orderRow(orderId);
      expect(order.cancelled_at).not.toBeNull();
      expect(order.confirmed_at).not.toBeNull();
    });
  });

  it("walks the whole happy path", async () => {
    await withRollback(client, async () => {
      const { orderId } = await sellerWithDraft("happy");

      for (const status of ["confirmed", "shipped", "delivered", "returned"]) {
        await setStatus(orderId, status);
      }

      expect((await orderRow(orderId)).status).toBe("returned");
    });
  });
});

describe("items are frozen once an order is confirmed", () => {
  it("a confirmed order refuses a new line", async () => {
    await withRollback(client, async () => {
      const { seller, orderId, productId, variantId } = await sellerWithDraft("frozen-add");
      await setStatus(orderId, "confirmed");

      await expect(
        insertOrderItem(client, seller, orderId, productId, variantId),
      ).rejects.toThrow(/order_items_frozen/);
    });
  });

  it("a confirmed order refuses a quantity change", async () => {
    await withRollback(client, async () => {
      const { orderId, itemId } = await sellerWithDraft("frozen-edit");
      await setStatus(orderId, "confirmed");

      // What was confirmed is what stock was taken for. Editing it afterwards
      // would leave the order and the stock telling different stories.
      await expect(
        client.query(`update public.order_items set quantity = 9 where id = $1`, [itemId]),
      ).rejects.toThrow(/order_items_frozen/);
    });
  });

  it("a confirmed order refuses removing a line", async () => {
    await withRollback(client, async () => {
      const { orderId, itemId } = await sellerWithDraft("frozen-delete");
      await setStatus(orderId, "confirmed");

      await expect(
        client.query(`delete from public.order_items where id = $1`, [itemId]),
      ).rejects.toThrow(/order_items_frozen/);
    });
  });
});

describe("status history writes itself", () => {
  it("creating an order records the first entry", async () => {
    await withRollback(client, async () => {
      const { orderId } = await sellerWithDraft("history-first");

      expect(await historyOf(orderId)).toEqual([
        { from_status: null, to_status: "draft", performed_by: null, note: null },
      ]);
    });
  });

  it("every transition appends an entry, in order", async () => {
    await withRollback(client, async () => {
      const { orderId } = await sellerWithDraft("history-chain");

      await setStatus(orderId, "confirmed");
      await setStatus(orderId, "shipped");

      expect((await historyOf(orderId)).map((h) => [h.from_status, h.to_status])).toEqual([
        [null, "draft"],
        ["draft", "confirmed"],
        ["confirmed", "shipped"],
      ]);
    });
  });

  it("records who made the change", async () => {
    await withRollback(client, async () => {
      const { seller, orderId } = await sellerWithDraft("history-actor");

      await asUser(client, seller.userId, () => setStatus(orderId, "confirmed"));

      const history = await historyOf(orderId);
      expect(history.at(-1)?.performed_by).toBe(seller.userId);
    });
  });

  it("carries a note supplied for the transition", async () => {
    await withRollback(client, async () => {
      const { orderId } = await sellerWithDraft("history-note");

      await client.query(
        `select set_config('pakcommerce.order_status_note', 'Customer changed her mind', true)`,
      );
      await setStatus(orderId, "cancelled");

      expect((await historyOf(orderId)).at(-1)?.note).toBe("Customer changed her mind");
    });
  });

  it("an edit that does not change status adds no entry", async () => {
    await withRollback(client, async () => {
      const { orderId } = await sellerWithDraft("history-quiet");

      await client.query(`update public.orders set customer_city = 'Karachi' where id = $1`, [
        orderId,
      ]);

      expect(await historyOf(orderId)).toHaveLength(1);
    });
  });

  it("an entry cannot be edited, even by the table owner", async () => {
    await withRollback(client, async () => {
      const { orderId } = await sellerWithDraft("history-edit");

      await expect(
        client.query(`update public.order_status_history set note = 'rewritten' where order_id = $1`, [
          orderId,
        ]),
      ).rejects.toThrow(/append-only/i);
    });
  });

  it("an entry with an illegal pair of statuses is refused", async () => {
    await withRollback(client, async () => {
      const { seller, orderId } = await sellerWithDraft("history-illegal");

      await expect(
        client.query(
          `insert into public.order_status_history
             (order_id, workspace_id, seller_id, from_status, to_status)
           values ($1, $2, $3, 'draft', 'delivered')`,
          [orderId, seller.workspaceId, seller.sellerId],
        ),
      ).rejects.toThrow(/order_status_history_legal_transition/);
    });
  });
});

describe("history survives the right deletions only", () => {
  it("variant used on an order cannot be deleted on its own", async () => {
    await withRollback(client, async () => {
      const { variantId } = await sellerWithDraft("variant-kept");

      await client.query(`delete from public.product_variants where id = $1`, [variantId]);

      await expect(client.query(`set constraints all immediate`)).rejects.toThrow(
        /order_items_variant_fkey/,
      );
    });
  });

  it("removing a workspace removes its orders, items and history", async () => {
    await withRollback(client, async () => {
      const { seller, orderId } = await sellerWithDraft("workspace-gone");
      await setStatus(orderId, "confirmed");

      await client.query(`delete from public.workspaces where id = $1`, [seller.workspaceId]);
      await client.query(`set constraints all immediate`);

      const { rows } = await client.query(
        `select (select count(*) from public.orders where id = $1)::int as orders,
                (select count(*) from public.order_items where order_id = $1)::int as items,
                (select count(*) from public.order_status_history where order_id = $1)::int as history`,
        [orderId],
      );
      expect(rows[0]).toEqual({ orders: 0, items: 0, history: 0 });
    });
  });

  it("closing a seller's account is not blocked by their order history", async () => {
    await withRollback(client, async () => {
      const { seller, orderId } = await sellerWithDraft("account-gone");
      await asUser(client, seller.userId, () => setStatus(orderId, "confirmed"));

      await client.query(`delete from auth.users where id = $1`, [seller.userId]);
      await client.query(`set constraints all immediate`);

      const { rows } = await client.query(`select id from public.orders where id = $1`, [orderId]);
      expect(rows).toHaveLength(0);
    });
  });
});
