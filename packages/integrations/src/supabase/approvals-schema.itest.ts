/**
 * Tier 2 — schema conformance and lifecycle for approval_requests (T-092).
 *
 * The approval contract (packages/shared/src/approvals, T-091) says what a
 * request looks like and how it may move. These tests fail the moment storage
 * stops agreeing with it: an enum value on one side only, a transition the
 * contract forbids, an AI or system role deciding instead of the seller, or a
 * request rewritten after the fact.
 *
 * Requires the local Supabase stack: `npx supabase start`.
 */

import {
  APPROVAL_TTL_HOURS,
  approvalActionKindValues,
  approvalActorValues,
  approvalEntityTypeValues,
  approvalReasonValues,
  approvalRequesterValues,
  approvalStatusValues,
  canTransitionApproval,
  type ApprovalActor,
  type ApprovalStatus,
} from "@pakcommerce/shared/approvals";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asUser,
  connect,
  createSeller,
  insertApprovalRequest,
  insertOrder,
  insertProduct,
  insertVariant,
  withRollback,
  type Seller,
} from "./testing/database.js";

let client: Client;

beforeAll(async () => {
  client = await connect();
});

afterAll(async () => {
  await client?.end();
});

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

function stockAction(variantId: string) {
  return {
    kind: "stock.update",
    variantId,
    productTitle: "Lawn kurta",
    currentQuantity: 10,
    proposedQuantity: 6,
    reason: null,
  };
}

/** A seller with one variant and a pending AI stock proposal for it. */
async function pendingStockRequest(label: string, overrides: Record<string, unknown> = {}) {
  const seller = await createSeller(client, label);
  const productId = await insertProduct(client, seller, `${label}-p`);
  const variantId = await insertVariant(client, seller, productId);
  const requestId = await insertApprovalRequest(client, seller, stockAction(variantId), overrides);
  return { seller, productId, variantId, requestId };
}

async function statusOf(id: string) {
  const { rows } = await client.query(
    `select status, reviewer_id, reviewer_note, decided_at, executed_at, failure_reason
     from public.approval_requests where id = $1`,
    [id],
  );
  return rows[0];
}

/** Runs `body` inside a savepoint so an expected error doesn't end the test's transaction. */
async function expectRefused(body: () => Promise<unknown>, pattern: RegExp) {
  await client.query("savepoint expect_refused");
  try {
    await expect(body()).rejects.toThrow(pattern);
  } finally {
    await client.query("rollback to savepoint expect_refused");
  }
}

function decide(seller: Seller, id: string, status: "approved" | "rejected", note: string | null = null) {
  return asUser(client, seller.userId, () =>
    client.query(
      `update public.approval_requests set status = $2::public.approval_status, reviewer_note = $3 where id = $1`,
      [id, status, note],
    ),
  );
}

describe("approval enums match the T-091 contract", () => {
  it.each([
    ["approval_action_kind", [...approvalActionKindValues]],
    ["approval_reason", [...approvalReasonValues]],
    ["approval_status", [...approvalStatusValues]],
    ["approval_actor", [...approvalActorValues]],
    ["approval_entity_type", [...approvalEntityTypeValues]],
    // A seller's own action never creates a request, so storage has no 'seller'.
    ["approval_requester", approvalRequesterValues.filter((value) => value !== "seller")],
  ])("%s", async (name, expected) => {
    expect(await enumValues(name)).toEqual(expected);
  });

  it("the transition function agrees with canTransitionApproval for every move and actor", async () => {
    const { rows } = await client.query<{ from_status: string; to_status: string; actor: string; allowed: boolean }>(
      `select f::text as from_status, t::text as to_status, a::text as actor,
              public.is_allowed_approval_status_transition(f, t, a) as allowed
       from unnest(enum_range(null::public.approval_status)) f
       cross join unnest(enum_range(null::public.approval_status)) t
       cross join unnest(enum_range(null::public.approval_actor)) a`,
    );
    expect(rows).toHaveLength(approvalStatusValues.length ** 2 * approvalActorValues.length);
    const disagreements = rows
      .filter(
        (row) =>
          row.allowed !==
          canTransitionApproval(
            row.from_status as ApprovalStatus,
            row.to_status as ApprovalStatus,
            row.actor as ApprovalActor,
          ),
      )
      .map((row) => `${row.actor}: ${row.from_status} -> ${row.to_status} (database says ${row.allowed})`);
    expect(disagreements).toEqual([]);
  });
});

describe("creating a request", () => {
  it("starts pending with a deadline APPROVAL_TTL_HOURS away", async () => {
    await withRollback(client, async () => {
      const { requestId } = await pendingStockRequest("ap-create");
      const { rows } = await client.query(
        `select status, (extract(epoch from expires_at - created_at) / 3600)::int as ttl_hours,
                reviewer_id, decided_at, executed_at, failure_reason
         from public.approval_requests where id = $1`,
        [requestId],
      );
      expect(rows[0]).toEqual({
        status: "pending",
        ttl_hours: APPROVAL_TTL_HOURS,
        reviewer_id: null,
        decided_at: null,
        executed_at: null,
        failure_reason: null,
      });
    });
  });

  it("accepts every kind of action against the right entity", async () => {
    await withRollback(client, async () => {
      const seller = await createSeller(client, "ap-kinds");
      const productId = await insertProduct(client, seller, "ap-kinds-p");
      const variantId = await insertVariant(client, seller, productId);
      const orderId = await insertOrder(client, seller);
      const money = { amountMinor: 250000, currency: "PKR" };

      const actions = [
        { kind: "order.confirm_ai_draft", orderId, conversationId: null, orderTotal: money, itemCount: 1 },
        stockAction(variantId),
        { kind: "courier.book_shipment", orderId, courier: "TCS", paymentMethod: "cod", orderTotal: money },
        { kind: "courier.cancel_shipment", orderId, courier: "TCS", trackingNumber: "T1", reason: null },
        {
          kind: "product.update_price",
          variantId,
          productTitle: "Lawn kurta",
          variantTitle: null,
          currentPrice: money,
          proposedPrice: { amountMinor: 230000, currency: "PKR" },
          proposedCompareAtPrice: null,
          reason: null,
        },
        {
          kind: "product.update_product",
          productId,
          productTitle: "Lawn kurta",
          current: { title: "Lawn kurta" },
          changes: { title: "Lawn kurta (3-piece)" },
          reason: null,
        },
      ];
      expect(actions.map((a) => a.kind)).toEqual([...approvalActionKindValues]);

      for (const action of actions) {
        await insertApprovalRequest(client, seller, action, { reasons: ["ai_changes_product"] });
      }
      const { rows } = await client.query(
        `select count(*)::int as n from public.approval_requests where workspace_id = $1`,
        [seller.workspaceId],
      );
      expect(rows[0].n).toBe(actions.length);
    });
  });

  it("refuses a request that does not start pending", async () => {
    await withRollback(client, async () => {
      await expectRefused(() => pendingStockRequest("ap-not-pending", { status: "approved" }), /created pending/);
    });
  });

  it("refuses 'seller' as the requester", async () => {
    await withRollback(client, async () => {
      await expectRefused(
        () => pendingStockRequest("ap-seller-req", { requestedBy: "seller" }),
        /invalid input value for enum/,
      );
    });
  });

  it("refuses an action whose kind differs from action_kind", async () => {
    await withRollback(client, async () => {
      await expectRefused(
        () => pendingStockRequest("ap-kind", { actionKind: "product.update_price" }),
        /approval_requests_action_kind_matches|approval_requests_entity_matches_action/,
      );
    });
  });

  it("refuses an entity that is not the one the action changes", async () => {
    await withRollback(client, async () => {
      const seller = await createSeller(client, "ap-entity");
      const productId = await insertProduct(client, seller, "ap-entity-p");
      const variantId = await insertVariant(client, seller, productId);
      const otherVariant = await insertVariant(client, seller, productId);

      await expectRefused(
        () => insertApprovalRequest(client, seller, stockAction(variantId), { entityId: otherVariant }),
        /approval_requests_entity_matches_action/,
      );
      await expectRefused(
        () =>
          insertApprovalRequest(client, seller, stockAction(variantId), {
            entityType: "product",
            entityId: productId,
          }),
        /approval_requests_entity_matches_action/,
      );
    });
  });

  it("refuses an entity from another workspace", async () => {
    await withRollback(client, async () => {
      const owner = await createSeller(client, "ap-owner");
      const productId = await insertProduct(client, owner, "ap-owner-p");
      const variantId = await insertVariant(client, owner, productId);
      const other = await createSeller(client, "ap-other");

      await expectRefused(
        () => insertApprovalRequest(client, other, stockAction(variantId)),
        /is not in workspace/,
      );
    });
  });

  it("needs at least one reason", async () => {
    await withRollback(client, async () => {
      await expectRefused(
        () => pendingStockRequest("ap-reasons", { reasons: [] }),
        /approval_requests_reasons_present/,
      );
    });
  });
});

describe("a seller decides", () => {
  it("approve records the signed-in seller and the time, whatever the client sends", async () => {
    await withRollback(client, async () => {
      const { seller, requestId } = await pendingStockRequest("ap-approve");
      const intruder = await createSeller(client, "ap-intruder");

      await asUser(client, seller.userId, () =>
        client.query(
          `update public.approval_requests
           set status = 'approved', reviewer_id = $2, decided_at = '2000-01-01', reviewer_note = 'Looks right'
           where id = $1`,
          [requestId, intruder.userId],
        ),
      );

      const row = await statusOf(requestId);
      expect(row.status).toBe("approved");
      expect(row.reviewer_id).toBe(seller.userId);
      expect(row.reviewer_note).toBe("Looks right");
      expect(row.decided_at.getFullYear()).toBeGreaterThan(2000);
    });
  });

  it("reject keeps the seller's note", async () => {
    await withRollback(client, async () => {
      const { seller, requestId } = await pendingStockRequest("ap-reject");
      await decide(seller, requestId, "rejected", "We still have 10 in the shop");
      expect(await statusOf(requestId)).toMatchObject({
        status: "rejected",
        reviewer_id: seller.userId,
        reviewer_note: "We still have 10 in the shop",
      });
    });
  });

  it("cannot approve a request past its deadline, but can still reject it", async () => {
    await withRollback(client, async () => {
      const { seller, requestId } = await pendingStockRequest("ap-late", {
        createdAt: new Date(Date.now() - 25 * 3_600_000).toISOString(),
        expiresAt: new Date(Date.now() - 3_600_000).toISOString(),
      });

      await expectRefused(() => decide(seller, requestId, "approved"), /can no longer be approved/);
      await decide(seller, requestId, "rejected");
      expect((await statusOf(requestId)).status).toBe("rejected");
    });
  });

  it("cannot expire or execute a request: those belong to the system", async () => {
    await withRollback(client, async () => {
      const { seller, requestId } = await pendingStockRequest("ap-seller-system");
      await expectRefused(
        () =>
          asUser(client, seller.userId, () =>
            client.query(`update public.approval_requests set status = 'expired' where id = $1`, [requestId]),
          ),
        /illegal approval transition by seller: pending -> expired/,
      );

      await decide(seller, requestId, "approved");
      await expectRefused(
        () =>
          asUser(client, seller.userId, () =>
            client.query(
              `update public.approval_requests set status = 'executed', executed_at = now() where id = $1`,
              [requestId],
            ),
          ),
        /illegal approval transition by seller: approved -> executed/,
      );
    });
  });

  it("a decision is final", async () => {
    await withRollback(client, async () => {
      const { seller, requestId } = await pendingStockRequest("ap-final");
      await decide(seller, requestId, "rejected");
      await expectRefused(
        () => decide(seller, requestId, "approved"),
        /illegal approval transition by seller: rejected -> approved/,
      );
    });
  });
});

describe("the system", () => {
  it("cannot approve or reject: only a seller decides", async () => {
    await withRollback(client, async () => {
      const { requestId } = await pendingStockRequest("ap-system-decide");
      await expectRefused(
        () =>
          client.query(
            `update public.approval_requests
             set status = 'approved', reviewer_id = seller_id, decided_at = now() where id = $1`,
            [requestId],
          ),
        /illegal approval transition by system: pending -> approved/,
      );
    });
  });

  it("expires a request only once its deadline has passed", async () => {
    await withRollback(client, async () => {
      const { requestId: fresh } = await pendingStockRequest("ap-expire-early");
      await expectRefused(
        () => client.query(`update public.approval_requests set status = 'expired' where id = $1`, [fresh]),
        /does not expire until/,
      );

      const { requestId: late } = await pendingStockRequest("ap-expire-late", {
        createdAt: new Date(Date.now() - 25 * 3_600_000).toISOString(),
        expiresAt: new Date(Date.now() - 3_600_000).toISOString(),
      });
      await client.query(`update public.approval_requests set status = 'expired' where id = $1`, [late]);
      expect(await statusOf(late)).toMatchObject({ status: "expired", reviewer_id: null, decided_at: null });
    });
  });

  it("records execution of an approved request and stamps the time itself", async () => {
    await withRollback(client, async () => {
      const { seller, requestId } = await pendingStockRequest("ap-exec");
      await decide(seller, requestId, "approved", "Go ahead");
      await client.query(`update public.approval_requests set status = 'executed' where id = $1`, [requestId]);

      const row = await statusOf(requestId);
      expect(row).toMatchObject({ status: "executed", reviewer_id: seller.userId, reviewer_note: "Go ahead" });
      expect(row.executed_at).toBeInstanceOf(Date);
    });
  });

  it("records a failure only with a reason", async () => {
    await withRollback(client, async () => {
      const { seller, requestId } = await pendingStockRequest("ap-fail");
      await decide(seller, requestId, "approved");

      await expectRefused(
        () => client.query(`update public.approval_requests set status = 'failed' where id = $1`, [requestId]),
        /approval_requests_failure_reason_iff_failed/,
      );
      await client.query(
        `update public.approval_requests set status = 'failed', failure_reason = 'Only 2 left in stock' where id = $1`,
        [requestId],
      );
      expect(await statusOf(requestId)).toMatchObject({ status: "failed", failure_reason: "Only 2 left in stock" });
    });
  });

  it("cannot rewrite the seller's decision while executing", async () => {
    await withRollback(client, async () => {
      const { seller, requestId } = await pendingStockRequest("ap-exec-note");
      await decide(seller, requestId, "approved", "Go ahead");
      await expectRefused(
        () =>
          client.query(
            `update public.approval_requests set status = 'executed', reviewer_note = 'Changed' where id = $1`,
            [requestId],
          ),
        /cannot change who decided/,
      );
    });
  });

  it("cannot run a request that was never approved", async () => {
    await withRollback(client, async () => {
      const { requestId } = await pendingStockRequest("ap-exec-pending");
      await expectRefused(
        () => client.query(`update public.approval_requests set status = 'executed' where id = $1`, [requestId]),
        /illegal approval transition by system: pending -> executed/,
      );
    });
  });
});

describe("what was asked for never changes", () => {
  it.each([
    ["the proposed action", `action = action || '{"proposedQuantity": 0}'::jsonb`],
    ["the reasons", `reasons = array['cod_high_value']::public.approval_reason[]`],
    ["the deadline", `expires_at = expires_at + interval '7 days'`],
    ["who asked", `requested_by = 'system'`],
  ])("refuses changing %s", async (_label, assignment) => {
    await withRollback(client, async () => {
      const { requestId } = await pendingStockRequest("ap-frozen");
      await expectRefused(
        () => client.query(`update public.approval_requests set ${assignment} where id = $1`, [requestId]),
        /cannot change/,
      );
    });
  });

  it("refuses an edit that doesn't move the status", async () => {
    await withRollback(client, async () => {
      const { seller, requestId } = await pendingStockRequest("ap-same-status");
      await expectRefused(
        () =>
          asUser(client, seller.userId, () =>
            client.query(`update public.approval_requests set reviewer_note = 'hm' where id = $1`, [requestId]),
          ),
        /only by moving to a new status/,
      );
    });
  });
});

describe("deleting a seller", () => {
  it("removes their decided requests with the account instead of blocking the delete", async () => {
    await withRollback(client, async () => {
      const { seller, requestId } = await pendingStockRequest("ap-delete-seller");
      await decide(seller, requestId, "approved", "Fine");

      await client.query("delete from auth.users where id = $1", [seller.userId]);
      // reviewer_id is checked at commit; run that check now, inside the test's transaction.
      await client.query("set constraints all immediate");

      const { rows } = await client.query("select 1 from public.approval_requests where id = $1", [requestId]);
      expect(rows).toHaveLength(0);
    });
  });
});
