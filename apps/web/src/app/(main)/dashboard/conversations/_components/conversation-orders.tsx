"use client";

import * as React from "react";
import Link from "next/link";
import type { Conversation } from "@pakcommerce/shared/conversations";

import { fetchOrders, type OrderListItemWithAi } from "@/lib/api/orders";
import { fetchCurrentWorkspace } from "@/lib/api/products";
import { formatPkr } from "@/lib/currency";

import { OrderCreatedViaBadge } from "../../orders/_components/order-ai-badge";
import { OrderStatusBadge, shortOrderId } from "../../orders/_components/order-badges";
import { ordersRefreshKey } from "./conversation-orders-model";

type Loaded = { key: string; orders: OrderListItemWithAi[] } | { key: string; error: true };

/** Clean borderless inspector section for orders created from this chat. */
export function ConversationOrders({
  conversationId,
  updatedConversation,
  refreshTick = 0,
}: {
  conversationId?: string;
  updatedConversation?: Conversation | null;
  refreshTick?: number;
}) {
  const [loaded, setLoaded] = React.useState<Loaded | null>(null);
  const key = conversationId ? `${conversationId}|${ordersRefreshKey(refreshTick, updatedConversation, conversationId)}` : "";

  React.useEffect(() => {
    if (!conversationId) return;
    let ignore = false;
    (async () => {
      try {
        const workspace = await fetchCurrentWorkspace();
        const result = await fetchOrders({ workspaceId: workspace.id, conversationId, sort: "newest", limit: 20 });
        if (!ignore) setLoaded({ key, orders: result.items });
      } catch {
        if (!ignore) setLoaded({ key, error: true });
      }
    })();
    return () => {
      ignore = true;
    };
  }, [conversationId, key]);

  if (!conversationId) return null;

  const current = loaded && loaded.key.startsWith(`${conversationId}|`) ? loaded : null;

  return (
    <section className="flex flex-col gap-3 p-4">
      <h2 className="font-medium text-muted-foreground text-[11px] uppercase tracking-wider">Orders from this chat</h2>

      {!current ? (
        <div className="h-10 animate-pulse rounded-lg bg-muted/60" />
      ) : "error" in current ? (
        <p className="text-destructive text-xs">Could not load orders.</p>
      ) : current.orders.length === 0 ? (
        <p className="text-muted-foreground text-xs">No orders from this chat yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {current.orders.map((order) => (
            <li key={order.id} className="flex flex-col gap-1.5 rounded-lg border bg-card p-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <Link href={`/dashboard/orders/${order.id}`} className="font-semibold hover:underline">
                  {shortOrderId(order.id)}
                </Link>
                <OrderStatusBadge status={order.status} />
              </div>
              <div className="flex items-center justify-between gap-2">
                <OrderCreatedViaBadge createdVia={order.createdVia} />
                <span className="font-medium">{formatPkr(order.total.amountMinor)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
