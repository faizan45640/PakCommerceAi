import type { SellerContext } from "../middleware/seller-context.js";
import { createApiSupabaseAdminClient } from "../lib/supabase.js";
import { enqueuePushStockJob } from "../queue/store-sync-queue.js";
import { getConversation } from "./conversation-service.js";

const STOCK_DEDUCTING_STATUSES = new Set(["confirmed", "packed", "shipped", "delivered"]);

export interface ResetCustomerResult {
  customerDeleted: boolean;
  deletedConversations: number;
  deletedOrders: number;
  restockedVariants: number;
}

/**
 * Fully deletes a conversation's customer (for clean end-to-end test resets):
 * restores inventory for locally-deducted orders, deletes orders/history/items,
 * wipes all chats + messages + LangGraph checkpoints for that customer, deletes
 * customer addresses + customer row, and queues outbound stock sync for restocked
 * variants. Ownership is proven via RLS before any admin write runs.
 */
export async function resetConversationCustomer(
  auth: SellerContext,
  workspaceId: string,
  conversationId: string,
): Promise<ResetCustomerResult> {
  // Prove ownership via RLS first.
  const conversation = await getConversation(auth, workspaceId, conversationId);
  const customerId = conversation.customerId;
  const admin = createApiSupabaseAdminClient();

  // 1. Collect all conversations belonging to this customer in the workspace.
  const conversationIds = new Set<string>([conversationId]);
  if (customerId) {
    const { data: convRows, error: convListErr } = await admin
      .from("conversations")
      .select("id")
      .eq("workspace_id", workspaceId)
      .eq("customer_id", customerId);
    if (convListErr) throw new Error(convListErr.message, { cause: convListErr });
    for (const row of convRows ?? []) {
      if (row.id) conversationIds.add(String(row.id));
    }
  }
  const convIdList = [...conversationIds];

  // 2. Collect all orders linked to this customer or any of their conversations.
  const orderMap = new Map<string, string>(); // orderId -> status
  if (customerId) {
    const { data: custOrders, error: custOrdersErr } = await admin
      .from("orders")
      .select("id, status")
      .eq("workspace_id", workspaceId)
      .eq("customer_id", customerId);
    if (custOrdersErr) throw new Error(custOrdersErr.message, { cause: custOrdersErr });
    for (const row of custOrders ?? []) {
      orderMap.set(String(row.id), String(row.status));
    }
  }
  if (convIdList.length > 0) {
    const { data: convOrders, error: convOrdersErr } = await admin
      .from("orders")
      .select("id, status")
      .eq("workspace_id", workspaceId)
      .in("conversation_id", convIdList);
    if (convOrdersErr) throw new Error(convOrdersErr.message, { cause: convOrdersErr });
    for (const row of convOrders ?? []) {
      orderMap.set(String(row.id), String(row.status));
    }
  }
  const orderIdList = [...orderMap.keys()];

  // 3. Determine which orders deducted stock locally (exclude external-store orders).
  const candidateRestockIds = [...orderMap.entries()]
    .filter(([, status]) => STOCK_DEDUCTING_STATUSES.has(status))
    .map(([orderId]) => orderId);

  const externalOrderIds = new Set<string>();
  if (candidateRestockIds.length > 0) {
    const { data: extLinks } = await (admin as any)
      .from("order_external_links")
      .select("order_id")
      .in("order_id", candidateRestockIds);
    for (const row of (extLinks as Array<{ order_id?: string | null }> | null) ?? []) {
      if (row.order_id) externalOrderIds.add(String(row.order_id));
    }
  }
  const restockOrderIds = candidateRestockIds.filter((orderId) => !externalOrderIds.has(orderId));

  // 4. Aggregate quantities to restock per variant and apply via adjust_stock RPC.
  const restockedVariantIds: string[] = [];
  if (restockOrderIds.length > 0) {
    const { data: items, error: itemsErr } = await admin
      .from("order_items")
      .select("variant_id, quantity")
      .eq("workspace_id", workspaceId)
      .in("order_id", restockOrderIds);
    if (itemsErr) throw new Error(itemsErr.message, { cause: itemsErr });

    const qtyByVariant = new Map<string, number>();
    for (const item of items ?? []) {
      const variantId = typeof item.variant_id === "string" ? item.variant_id : null;
      const qty = Number(item.quantity ?? 0);
      if (!variantId || !Number.isFinite(qty) || qty <= 0) continue;
      qtyByVariant.set(variantId, (qtyByVariant.get(variantId) ?? 0) + qty);
    }

    if (qtyByVariant.size > 0) {
      const variantIds = [...qtyByVariant.keys()];
      const { data: variants, error: varErr } = await admin
        .from("product_variants")
        .select("id, quantity_on_hand, track_inventory")
        .eq("workspace_id", workspaceId)
        .in("id", variantIds);
      if (varErr) throw new Error(varErr.message, { cause: varErr });

      for (const variant of variants ?? []) {
        if (!variant.track_inventory) continue;
        const variantId = String(variant.id);
        const currentQty = Number(variant.quantity_on_hand ?? 0);
        const delta = qtyByVariant.get(variantId) ?? 0;
        if (delta <= 0) continue;
        const { error: adjustErr } = await auth.db.rpc("adjust_stock", {
          p_workspace_id: workspaceId,
          p_variant_id: variantId,
          p_target_quantity: currentQty + delta,
          p_reason: "correction",
          p_note: "Customer reset: restocked from deleted test orders",
        });
        if (adjustErr) {
          if (adjustErr.message?.includes("stock_not_tracked")) continue;
          throw new Error(adjustErr.message, { cause: adjustErr });
        }
        restockedVariantIds.push(variantId);
      }
    }
  }

  // 5. Delete in FK-safe order (orders -> conversations -> customer).
  if (orderIdList.length > 0) {
    const { error: histErr } = await admin
      .from("order_status_history")
      .delete()
      .eq("workspace_id", workspaceId)
      .in("order_id", orderIdList);
    if (histErr) throw new Error(histErr.message, { cause: histErr });

    const { error: itemDelErr } = await admin
      .from("order_items")
      .delete()
      .eq("workspace_id", workspaceId)
      .in("order_id", orderIdList);
    if (itemDelErr) throw new Error(itemDelErr.message, { cause: itemDelErr });

    const { error: orderDelErr } = await admin
      .from("orders")
      .delete()
      .eq("workspace_id", workspaceId)
      .in("id", orderIdList);
    if (orderDelErr) throw new Error(orderDelErr.message, { cause: orderDelErr });
  }

  if (convIdList.length > 0) {
    const { error: msgDelErr } = await admin
      .from("messages")
      .delete()
      .eq("workspace_id", workspaceId)
      .in("conversation_id", convIdList);
    if (msgDelErr) throw new Error(msgDelErr.message, { cause: msgDelErr });

    const { error: convDelErr } = await admin
      .from("conversations")
      .delete()
      .eq("workspace_id", workspaceId)
      .in("id", convIdList);
    if (convDelErr) throw new Error(convDelErr.message, { cause: convDelErr });
  }

  let customerDeleted = false;
  if (customerId) {
    const { error: notesErr } = await admin
      .from("customer_notes")
      .delete()
      .eq("workspace_id", workspaceId)
      .eq("customer_id", customerId);
    if (notesErr) throw new Error(notesErr.message, { cause: notesErr });

    const { error: custDelErr } = await admin
      .from("customers")
      .delete()
      .eq("workspace_id", workspaceId)
      .eq("id", customerId);
    if (custDelErr) throw new Error(custDelErr.message, { cause: custDelErr });
    customerDeleted = true;
  }

  // 6. Best-effort wipe of LangGraph checkpoint memory for every deleted thread.
  const mlUrl = process.env.ML_URL?.trim();
  const token = process.env.AGENT_SERVICE_TOKEN?.trim();
  if (mlUrl && token && convIdList.length > 0) {
    const endpoint = `${mlUrl.replace(/\/+$/, "")}/agent/reset`;
    await Promise.allSettled(
      convIdList.map((cid) =>
        fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ conversationId: cid }),
          signal: AbortSignal.timeout(10_000),
        }),
      ),
    );
  }

  // 7. Best-effort push of restored stock counts to connected Shopify/WooCommerce stores.
  if (restockedVariantIds.length > 0) {
    await enqueuePushStockJob({
      workspaceId,
      variantIds: restockedVariantIds,
      triggeredBy: "adjustment",
    }).catch(() => undefined);
  }

  return {
    customerDeleted,
    deletedConversations: convIdList.length,
    deletedOrders: orderIdList.length,
    restockedVariants: restockedVariantIds.length,
  };
}
