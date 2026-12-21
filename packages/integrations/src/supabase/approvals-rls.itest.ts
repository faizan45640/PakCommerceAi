/**
 * Tier 2 — access control for approval_requests (T-092).
 *
 * A seller sees, creates and decides only their own shop's requests. Nobody
 * deletes one (it is the audit trail), anonymous visitors get nothing, and
 * the copilot's mutateDatabase tool cannot write here at all, so the AI can
 * never approve its own request by running SQL as the seller.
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
  insertApprovalRequest,
  insertProduct,
  insertVariant,
  withRollback,
} from "./testing/database.js";

let client: Client;

beforeAll(async () => {
  client = await connect();
});

afterAll(async () => {
  await client?.end();
});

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

async function sellerWithRequest(label: string) {
  const seller = await createSeller(client, label);
  const productId = await insertProduct(client, seller, `${label}-p`);
  const variantId = await insertVariant(client, seller, productId);
  const requestId = await insertApprovalRequest(client, seller, stockAction(variantId));
  return { seller, variantId, requestId };
}

describe("approval_requests access", () => {
  it("a seller reads only their own requests", async () => {
    await withRollback(client, async () => {
      const mine = await sellerWithRequest("ap-rls-mine");
      await sellerWithRequest("ap-rls-theirs");

      const ids = await asUser(client, mine.seller.userId, async () => {
        const { rows } = await client.query<{ id: string }>(`select id from public.approval_requests`);
        return rows.map((row) => row.id);
      });
      expect(ids).toEqual([mine.requestId]);
    });
  });

  it("a seller's session can create a request for their own shop (the copilot runs as the seller)", async () => {
    await withRollback(client, async () => {
      const seller = await createSeller(client, "ap-rls-create");
      const productId = await insertProduct(client, seller, "ap-rls-create-p");
      const variantId = await insertVariant(client, seller, productId);

      const id = await asUser(client, seller.userId, () =>
        insertApprovalRequest(client, seller, stockAction(variantId), {
          // A seller session cannot back-date a request or stretch its deadline.
          createdAt: "2000-01-01T00:00:00Z",
          expiresAt: "2100-01-01T00:00:00Z",
        }),
      );

      const { rows } = await client.query(
        `select created_at > now() - interval '1 minute' as fresh,
                expires_at = created_at + interval '24 hours' as standard_deadline
         from public.approval_requests where id = $1`,
        [id],
      );
      expect(rows[0]).toEqual({ fresh: true, standard_deadline: true });
    });
  });

  it("a seller cannot create a request in another seller's shop", async () => {
    await withRollback(client, async () => {
      const owner = await createSeller(client, "ap-rls-owner");
      const productId = await insertProduct(client, owner, "ap-rls-owner-p");
      const variantId = await insertVariant(client, owner, productId);
      const intruder = await createSeller(client, "ap-rls-intruder");

      await expect(
        asUser(client, intruder.userId, () => insertApprovalRequest(client, owner, stockAction(variantId))),
      // The entity check (the variant is not visible to the intruder) or RLS: either way, refused.
      ).rejects.toThrow(/row-level security|is not in workspace/i);
    });
  });

  it("a seller cannot decide another seller's request", async () => {
    await withRollback(client, async () => {
      const { requestId } = await sellerWithRequest("ap-rls-decide-owner");
      const intruder = await createSeller(client, "ap-rls-decide-intruder");

      const updated = await asUser(client, intruder.userId, async () => {
        const result = await client.query(
          `update public.approval_requests set status = 'approved' where id = $1`,
          [requestId],
        );
        return result.rowCount;
      });
      expect(updated).toBe(0);

      const { rows } = await client.query(`select status from public.approval_requests where id = $1`, [requestId]);
      expect(rows[0].status).toBe("pending");
    });
  });

  it("nobody can delete a request through the API roles", async () => {
    await withRollback(client, async () => {
      const { seller, requestId } = await sellerWithRequest("ap-rls-delete");
      await expect(
        asUser(client, seller.userId, () =>
          client.query(`delete from public.approval_requests where id = $1`, [requestId]),
        ),
      ).rejects.toThrow(/permission denied/i);
    });
  });

  it("the server role cannot delete a request either", async () => {
    await withRollback(client, async () => {
      const { requestId } = await sellerWithRequest("ap-rls-delete-service");
      await client.query(`set local role service_role`);
      await expect(
        client.query(`delete from public.approval_requests where id = $1`, [requestId]),
      ).rejects.toThrow(/permission denied/i);
    });
  });

  it("deleting the workspace still removes its requests", async () => {
    await withRollback(client, async () => {
      const { seller, requestId } = await sellerWithRequest("ap-rls-cascade");
      await client.query(`delete from public.workspaces where id = $1`, [seller.workspaceId]);
      const { rows } = await client.query(`select 1 from public.approval_requests where id = $1`, [requestId]);
      expect(rows).toHaveLength(0);
    });
  });

  it("anonymous visitors cannot read requests", async () => {
    await withRollback(client, async () => {
      await sellerWithRequest("ap-rls-anon");
      await expect(
        asAnon(client, () => client.query(`select id from public.approval_requests`)),
      ).rejects.toThrow(/permission denied/i);
    });
  });
});

describe("the copilot's mutateDatabase tool cannot touch approvals", () => {
  function mutation(sql: string) {
    return client.query(`select public.run_guarded_mutation($1) as result`, [sql]);
  }

  it("cannot approve a request as the seller", async () => {
    await withRollback(client, async () => {
      const { seller, requestId } = await sellerWithRequest("ap-copilot-approve");
      await expect(
        asUser(client, seller.userId, () =>
          mutation(`update public.approval_requests set status = 'approved' where id = '${requestId}'`),
        ),
      ).rejects.toThrow(/copilot_mutation_refused: approval requests/i);
    });
  });

  it("cannot create a request either", async () => {
    await withRollback(client, async () => {
      const { seller, variantId } = await sellerWithRequest("ap-copilot-insert");
      const action = JSON.stringify(stockAction(variantId)).replace(/'/g, "''");
      await expect(
        asUser(client, seller.userId, () =>
          mutation(
            `insert into public.approval_requests
               (workspace_id, seller_id, requested_by, action_kind, action, entity_type, entity_id, reasons)
             values ('${seller.workspaceId}', '${seller.sellerId}', 'ai_copilot', 'stock.update',
                     '${action}'::jsonb, 'product_variant', '${variantId}', array['ai_changes_stock']::public.approval_reason[])`,
          ),
        ),
      ).rejects.toThrow(/copilot_mutation_refused: approval requests/i);
    });
  });
});
