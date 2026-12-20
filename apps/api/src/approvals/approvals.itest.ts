/**
 * Tier 2 — the approval API end to end (T-093).
 *
 * Real Express app, real JWTs, real Postgres with RLS and the T-092 triggers.
 * Requires the local Supabase stack: `npx supabase start`.
 */
import { approvalDecisionResultSchema, approvalRequestSchema } from "@pakcommerce/shared";
import { createSupabaseAdminClient } from "@pakcommerce/integrations/supabase";
import request from "supertest";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../app.js";
import { createApiSupabaseAdminClient, createApiSupabaseUserClient } from "../lib/supabase.js";
import type { SellerContext } from "../middleware/seller-context.js";
import {
  LOCAL_ANON_KEY,
  LOCAL_SERVICE_ROLE_KEY,
  LOCAL_SUPABASE_URL,
  applyTestEnv,
  createTestSeller,
  createTestVariant,
  deleteTestSeller,
  type TestSeller,
} from "../testing/api-test-env.js";
import { stubApprovalExecutors, type ApprovalExecutors } from "./approval-executors.js";
import { decideApprovalRequest, type ApprovalServiceDeps } from "./approval-service.js";

const APPROVALS = "/api/v1/approvals";
const app = () => createApp();
const admin = () =>
  createSupabaseAdminClient({ url: LOCAL_SUPABASE_URL, anonKey: LOCAL_ANON_KEY, serviceRoleKey: LOCAL_SERVICE_ROLE_KEY });

let alice: TestSeller;
let bob: TestSeller;

beforeAll(() => {
  applyTestEnv();
});

beforeEach(async () => {
  alice = await createTestSeller("ap-alice");
  bob = await createTestSeller("ap-bob");
});

afterEach(async () => {
  await deleteTestSeller(alice);
  await deleteTestSeller(bob);
});

function as(seller: TestSeller, method: "get" | "post", path: string) {
  return request(app())[method](path).set("Authorization", `Bearer ${seller.accessToken}`);
}

function stockAction(variantId: string, proposedQuantity = 6) {
  return {
    kind: "stock.update",
    variantId,
    productTitle: "Lawn Kurta",
    currentQuantity: 10,
    proposedQuantity,
    reason: "Counted 6 on the shelf",
  };
}

async function createStockRequest(seller: TestSeller) {
  const { variantId } = await createTestVariant(seller);
  const response = await as(seller, "post", APPROVALS).send({
    workspaceId: seller.workspaceId,
    requestedBy: "ai_copilot",
    action: stockAction(variantId),
  });
  expect(response.status).toBe(201);
  return { variantId, id: response.body.data.id as string };
}

/** A draft order through the real API, so it has a customer. */
async function createDraftOrder(seller: TestSeller): Promise<{ orderId: string; customerId: string }> {
  const { productId, variantId } = await createTestVariant(seller);
  const response = await as(seller, "post", "/api/v1/orders").send({
    workspaceId: seller.workspaceId,
    channel: "manual",
    customer: { name: "Ayesha Khan", phone: "+923001112233", city: "Lahore" },
    items: [{ productId, variantId, quantity: 1 }],
  });
  expect(response.status).toBe(201);
  const orderId = response.body.data.id as string;
  const { data } = await admin().from("orders").select("customer_id").eq("id", orderId).single();
  return { orderId, customerId: data!.customer_id };
}

/** Arranges an overdue pending request directly (the system may set its own times). */
async function insertOverdueRequest(seller: TestSeller): Promise<string> {
  const { variantId } = await createTestVariant(seller);
  const { data, error } = await admin()
    .from("approval_requests")
    .insert({
      workspace_id: seller.workspaceId,
      seller_id: seller.sellerId,
      requested_by: "ai_copilot",
      action_kind: "stock.update",
      action: stockAction(variantId),
      entity_type: "product_variant",
      entity_id: variantId,
      reasons: ["ai_changes_stock"],
      created_at: new Date(Date.now() - 25 * 3_600_000).toISOString(),
      expires_at: new Date(Date.now() - 3_600_000).toISOString(),
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return data.id;
}

describe("authentication", () => {
  it("rejects a request with no token", async () => {
    const response = await request(app()).get(`${APPROVALS}?workspaceId=${alice.workspaceId}`);
    expect(response.status).toBe(401);
  });
});

describe("create", () => {
  it("queues an AI stock change with the reasons worked out on the server", async () => {
    const { variantId } = await createTestVariant(alice);
    const response = await as(alice, "post", APPROVALS).send({
      workspaceId: alice.workspaceId,
      requestedBy: "ai_copilot",
      action: stockAction(variantId),
    });

    expect(response.status).toBe(201);
    const created = approvalRequestSchema.parse(response.body.data);
    expect(created).toMatchObject({
      status: "pending",
      requestedBy: "ai_copilot",
      entityType: "product_variant",
      entityId: variantId,
      reasons: ["ai_changes_stock"],
      sellerId: alice.sellerId,
      reviewerId: null,
    });
    const hours = (Date.parse(created.expiresAt) - Date.parse(created.createdAt)) / 3_600_000;
    expect(hours).toBe(24);
  });

  it("refuses an action that doesn't need approval", async () => {
    const { variantId } = await createTestVariant(alice);
    const response = await as(alice, "post", APPROVALS).send({
      workspaceId: alice.workspaceId,
      requestedBy: "system",
      action: stockAction(variantId),
    });
    expect(response.status).toBe(400);
    expect(response.body.error.message).toMatch(/doesn't need the seller's approval/);
  });

  it("refuses a seller as the requester", async () => {
    const { variantId } = await createTestVariant(alice);
    const response = await as(alice, "post", APPROVALS).send({
      workspaceId: alice.workspaceId,
      requestedBy: "seller",
      action: stockAction(variantId),
    });
    expect(response.status).toBe(400);
  });

  it("answers 404 for another seller's product", async () => {
    const { variantId } = await createTestVariant(bob);
    const response = await as(alice, "post", APPROVALS).send({
      workspaceId: alice.workspaceId,
      requestedBy: "ai_copilot",
      action: stockAction(variantId),
    });
    expect(response.status).toBe(404);
  });

  it("answers 404 for another seller's workspace", async () => {
    const { variantId } = await createTestVariant(alice);
    const response = await as(alice, "post", APPROVALS).send({
      workspaceId: bob.workspaceId,
      requestedBy: "ai_copilot",
      action: stockAction(variantId),
    });
    expect(response.status).toBe(404);
  });

  it("asks before the sales agent confirms an order, unless the seller turned on auto-confirm", async () => {
    const { orderId } = await createDraftOrder(alice);
    const confirm = {
      kind: "order.confirm_ai_draft",
      orderId,
      conversationId: null,
      orderTotal: { amountMinor: 250000, currency: "PKR" },
      itemCount: 1,
    };
    const send = () =>
      as(alice, "post", APPROVALS).send({ workspaceId: alice.workspaceId, requestedBy: "ai_sales_agent", action: confirm });

    await admin()
      .from("sales_agent_settings")
      .upsert({ workspace_id: alice.workspaceId, seller_id: alice.sellerId, auto_confirm_orders: false });
    const waits = await send();
    expect(waits.status).toBe(201);
    expect(waits.body.data.reasons).toEqual(["ai_confirms_order"]);

    await admin()
      .from("sales_agent_settings")
      .update({ auto_confirm_orders: true })
      .eq("workspace_id", alice.workspaceId);
    expect((await send()).status).toBe(400);
  });

  it("asks before booking a risky cash-on-delivery courier, using the customer's real history", async () => {
    const { orderId, customerId } = await createDraftOrder(alice);
    const book = (amountMinor: number, paymentMethod: "cod" | "prepaid") =>
      as(alice, "post", APPROVALS).send({
        workspaceId: alice.workspaceId,
        requestedBy: "ai_copilot",
        action: {
          kind: "courier.book_shipment",
          orderId,
          courier: "TCS",
          paymentMethod,
          orderTotal: { amountMinor, currency: "PKR" },
        },
      });

    expect((await book(2_500_000, "prepaid")).status).toBe(400);
    expect((await book(250_000, "cod")).status).toBe(400);

    const highValue = await book(2_500_000, "cod");
    expect(highValue.status).toBe(201);
    expect(highValue.body.data.reasons).toEqual(["cod_high_value"]);

    await admin().from("customer_notes").insert({
      customer_id: customerId,
      workspace_id: alice.workspaceId,
      seller_id: alice.sellerId,
      kind: "risk",
      body: "Refused a parcel last month",
    });
    const flagged = await book(250_000, "cod");
    expect(flagged.status).toBe(201);
    expect(flagged.body.data.reasons).toEqual(["customer_flagged"]);
  });
});

describe("list and read", () => {
  it("lists a workspace's requests newest first, filtered by status", async () => {
    const first = await createStockRequest(alice);
    const second = await createStockRequest(alice);
    await as(alice, "post", `${APPROVALS}/${first.id}/decision`).send({
      workspaceId: alice.workspaceId,
      decision: "reject",
    });

    const all = await as(alice, "get", `${APPROVALS}?workspaceId=${alice.workspaceId}`);
    expect(all.status).toBe(200);
    expect(all.body.data.map((r: { id: string }) => r.id)).toEqual([second.id, first.id]);
    expect(all.body.meta).toEqual({ page: 1, pageSize: 25, total: 2 });

    const pending = await as(alice, "get", `${APPROVALS}?workspaceId=${alice.workspaceId}&statuses=pending`);
    expect(pending.body.data.map((r: { id: string }) => r.id)).toEqual([second.id]);
  });

  it("pages with a cursor", async () => {
    await createStockRequest(alice);
    await createStockRequest(alice);
    const page1 = await as(alice, "get", `${APPROVALS}?workspaceId=${alice.workspaceId}&limit=1`);
    expect(page1.body.data).toHaveLength(1);
    expect(page1.body.nextCursor).toEqual(expect.any(String));
    const page2 = await as(
      alice,
      "get",
      `${APPROVALS}?workspaceId=${alice.workspaceId}&limit=1&cursor=${page1.body.nextCursor}`,
    );
    expect(page2.body.data).toHaveLength(1);
    expect(page2.body.data[0].id).not.toBe(page1.body.data[0].id);
    expect(page2.body.nextCursor).toBeNull();
  });

  it("another seller can neither list nor read them", async () => {
    const { id } = await createStockRequest(alice);
    expect((await as(bob, "get", `${APPROVALS}?workspaceId=${alice.workspaceId}`)).status).toBe(404);
    expect((await as(bob, "get", `${APPROVALS}/${id}?workspaceId=${alice.workspaceId}`)).status).toBe(404);

    const own = await as(alice, "get", `${APPROVALS}/${id}?workspaceId=${alice.workspaceId}`);
    expect(own.status).toBe(200);
    expect(own.body.data.id).toBe(id);
  });
});

describe("decide", () => {
  it("rejects with the seller's note and runs nothing", async () => {
    const { id } = await createStockRequest(alice);
    const response = await as(alice, "post", `${APPROVALS}/${id}/decision`).send({
      workspaceId: alice.workspaceId,
      decision: "reject",
      note: "We still have 10",
    });

    expect(response.status).toBe(200);
    const result = approvalDecisionResultSchema.parse(response.body.data);
    expect(result.execution).toBeNull();
    expect(result.request).toMatchObject({
      status: "rejected",
      reviewerId: alice.userId,
      reviewerNote: "We still have 10",
    });
  });

  it("approves, then reports honestly that the stub didn't run anything", async () => {
    const { id, variantId } = await createStockRequest(alice);
    const response = await as(alice, "post", `${APPROVALS}/${id}/decision`).send({
      workspaceId: alice.workspaceId,
      decision: "approve",
    });

    expect(response.status).toBe(200);
    const result = approvalDecisionResultSchema.parse(response.body.data);
    expect(result.request).toMatchObject({ status: "approved", reviewerId: alice.userId, executedAt: null });
    expect(result.execution).toEqual({
      outcome: "not_run",
      message: expect.stringMatching(/nothing was changed/),
    });

    const { data } = await admin().from("product_variants").select("quantity_on_hand").eq("id", variantId).single();
    expect(data!.quantity_on_hand).toBe(10);
  });

  it("a request is decided once", async () => {
    const { id } = await createStockRequest(alice);
    const decide = (decision: "approve" | "reject") =>
      as(alice, "post", `${APPROVALS}/${id}/decision`).send({ workspaceId: alice.workspaceId, decision });

    expect((await decide("reject")).status).toBe(200);
    const again = await decide("approve");
    expect(again.status).toBe(409);
    expect(again.body.error.message).toBe("This request is already rejected.");
  });

  it("another seller cannot decide it", async () => {
    const { id } = await createStockRequest(alice);
    const response = await as(bob, "post", `${APPROVALS}/${id}/decision`).send({
      workspaceId: alice.workspaceId,
      decision: "approve",
    });
    expect(response.status).toBe(404);
  });

  it("an overdue request can't be approved and is marked expired", async () => {
    const id = await insertOverdueRequest(alice);
    const response = await as(alice, "post", `${APPROVALS}/${id}/decision`).send({
      workspaceId: alice.workspaceId,
      decision: "approve",
    });
    expect(response.status).toBe(409);
    expect(response.body.error.message).toMatch(/expired/);

    const read = await as(alice, "get", `${APPROVALS}/${id}?workspaceId=${alice.workspaceId}`);
    expect(read.body.data.status).toBe("expired");
  });
});

describe("expire", () => {
  it("expires only overdue requests and says how many", async () => {
    const overdue = await insertOverdueRequest(alice);
    const fresh = await createStockRequest(alice);

    const response = await as(alice, "post", `${APPROVALS}/expire`).send({ workspaceId: alice.workspaceId });
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ expired: 1 });

    const list = await as(alice, "get", `${APPROVALS}?workspaceId=${alice.workspaceId}`);
    const byId = Object.fromEntries(list.body.data.map((r: { id: string; status: string }) => [r.id, r.status]));
    expect(byId).toEqual({ [overdue]: "expired", [fresh.id]: "pending" });
  });

  it("the list never shows an overdue request as waiting", async () => {
    await insertOverdueRequest(alice);
    const pending = await as(alice, "get", `${APPROVALS}?workspaceId=${alice.workspaceId}&statuses=pending`);
    expect(pending.body.data).toEqual([]);
  });

  it("can't expire another seller's workspace", async () => {
    await insertOverdueRequest(alice);
    const response = await as(bob, "post", `${APPROVALS}/expire`).send({ workspaceId: alice.workspaceId });
    expect(response.status).toBe(404);
  });
});

describe("execute", () => {
  it("only runs an approved request", async () => {
    const { id } = await createStockRequest(alice);
    const early = await as(alice, "post", `${APPROVALS}/${id}/execute`).send({ workspaceId: alice.workspaceId });
    expect(early.status).toBe(409);

    await as(alice, "post", `${APPROVALS}/${id}/decision`).send({ workspaceId: alice.workspaceId, decision: "approve" });
    const retry = await as(alice, "post", `${APPROVALS}/${id}/execute`).send({ workspaceId: alice.workspaceId });
    expect(retry.status).toBe(200);
    expect(retry.body.data.execution.outcome).toBe("not_run");
    expect(retry.body.data.request.status).toBe("approved");
  });

  describe("with a real executor in place of the stub", () => {
    const context = (seller: TestSeller): SellerContext => ({
      sellerId: seller.sellerId,
      db: createApiSupabaseUserClient(seller.accessToken),
    });
    const deps = (stock: ApprovalExecutors["stock.update"]): ApprovalServiceDeps => ({
      system: createApiSupabaseAdminClient,
      executors: { ...stubApprovalExecutors, "stock.update": stock },
      now: () => new Date(),
    });

    it("records a successful run as executed", async () => {
      const { id } = await createStockRequest(alice);
      const result = await decideApprovalRequest(
        context(alice),
        id,
        { workspaceId: alice.workspaceId, decision: "approve" },
        deps(async () => ({ outcome: "executed" })),
      );
      expect(result.execution).toEqual({ outcome: "executed", message: null });
      expect(result.request.status).toBe("executed");
      expect(result.request.executedAt).toEqual(expect.any(String));
      expect(result.request.reviewerId).toBe(alice.userId);
    });

    it("records a run that couldn't happen as failed, with the reason", async () => {
      const { id } = await createStockRequest(alice);
      const result = await decideApprovalRequest(
        context(alice),
        id,
        { workspaceId: alice.workspaceId, decision: "approve" },
        deps(async () => {
          throw new Error("Only 2 left in stock");
        }),
      );
      expect(result.execution).toEqual({ outcome: "failed", message: "Only 2 left in stock" });
      expect(result.request).toMatchObject({ status: "failed", failureReason: "Only 2 left in stock" });
    });
  });
});
