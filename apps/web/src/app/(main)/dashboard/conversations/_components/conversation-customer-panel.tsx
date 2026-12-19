"use client";

import * as React from "react";
import Link from "next/link";
import { format, parseISO } from "date-fns";
import { AlertTriangle, ExternalLink } from "lucide-react";
import type { Conversation } from "@pakcommerce/shared/conversations";
import type { CustomerContext } from "@pakcommerce/shared/customers";

import { Button } from "@/components/ui/button";
import { fetchConversationById } from "@/lib/api/conversations";
import { fetchCustomerContext } from "@/lib/api/customers";
import { fetchCurrentWorkspace } from "@/lib/api/products";
import { formatPkr } from "@/lib/currency";

import { CustomerLink } from "../../customers/_components/customer-link";
import { customerProfileHref } from "../../customers/_components/customer-links";
import { CustomerTagList } from "../../customers/_components/customer-tag-badge";
import { OrderStatusBadge, shortOrderId } from "../../orders/_components/order-badges";
import { customerLookupFor, customerLookupKey, orderCountLabel } from "./conversation-customer-panel-model";

type Loaded = { id: string; workspaceId: string; conversation: Conversation } | { id: string; error: true };
type Looked = { key: string; context: CustomerContext } | { key: string; error: true };

/** Clean borderless inspector section for Customer 360 details. */
export function ConversationCustomerPanel({
  conversationId,
  updatedConversation,
  refreshTick = 0,
}: {
  conversationId?: string;
  updatedConversation?: Conversation | null;
  refreshTick?: number;
}) {
  const [loaded, setLoaded] = React.useState<Loaded | null>(null);
  const [looked, setLooked] = React.useState<Looked | null>(null);
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    if (!conversationId) return;
    let ignore = false;
    (async () => {
      try {
        const workspace = await fetchCurrentWorkspace();
        const conversation = await fetchConversationById(workspace.id, conversationId);
        if (!ignore) setLoaded({ id: conversationId, workspaceId: workspace.id, conversation });
      } catch {
        if (!ignore) setLoaded({ id: conversationId, error: true });
      }
    })();
    return () => {
      ignore = true;
    };
  }, [conversationId, attempt]);

  const base = loaded && loaded.id === conversationId ? loaded : null;
  const conversation =
    updatedConversation && updatedConversation.id === conversationId
      ? updatedConversation
      : base && !("error" in base)
        ? base.conversation
        : null;
  const workspaceId = base && !("error" in base) ? base.workspaceId : null;
  const lookup = conversation ? customerLookupFor(conversation) : null;
  const key = lookup ? customerLookupKey(lookup) : null;
  const customerId = lookup && "customerId" in lookup ? lookup.customerId : undefined;
  const phone = lookup && "phone" in lookup ? lookup.phone : undefined;

  React.useEffect(() => {
    if (!workspaceId || !key) return;
    let ignore = false;
    const target = customerId ? { customerId } : { phone: phone ?? "" };
    fetchCustomerContext(workspaceId, target)
      .then((context) => {
        if (!ignore) setLooked({ key, context });
      })
      .catch(() => {
        if (!ignore) setLooked({ key, error: true });
      });
    return () => {
      ignore = true;
    };
  }, [workspaceId, key, customerId, phone, attempt, refreshTick]);

  if (!conversationId) return null;

  const result = looked && looked.key === key ? looked : null;
  const failed = (base && "error" in base) || (result && "error" in result);
  const retry = () => {
    setLoaded(null);
    setLooked(null);
    setAttempt((n) => n + 1);
  };

  return (
    <section className="flex flex-col gap-3 p-4">
      <h2 className="font-medium text-muted-foreground text-[11px] uppercase tracking-wider">Customer</h2>

      {failed ? (
        <div className="flex flex-col items-start gap-2 text-xs">
          <p className="text-destructive">Could not load customer.</p>
          <Button variant="outline" size="sm" className="h-7 text-xs" onClick={retry}>
            Retry
          </Button>
        </div>
      ) : !result || "error" in result ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <div className="h-4 w-32 animate-pulse rounded bg-muted" />
          <div className="h-12 w-full animate-pulse rounded-lg bg-muted/60" />
        </div>
      ) : result.context.found ? (
        <FoundCustomer context={result.context} />
      ) : (
        <div className="rounded-lg border bg-card p-3 text-xs">
          <p className="font-medium">New buyer</p>
          <p className="mt-0.5 text-muted-foreground">No orders yet · {conversation?.buyerPhone}</p>
        </div>
      )}
    </section>
  );
}

function FoundCustomer({ context }: { context: Extract<CustomerContext, { found: true }> }) {
  const { customer, summary, tags, riskNotes, recentOrders } = context;
  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-col gap-1">
        <CustomerLink customerId={customer.id} className="font-semibold text-sm hover:underline">
          {customer.name}
        </CustomerLink>
        <p className="text-muted-foreground text-xs">{customer.phone}</p>
        {tags.length > 0 ? (
          <div className="pt-1">
            <CustomerTagList tags={tags} />
          </div>
        ) : null}
      </div>

      <div className="grid grid-cols-3 gap-1.5 rounded-lg border bg-card p-2 text-center">
        <div>
          <p className="font-semibold text-xs">{summary.completedOrderCount}</p>
          <p className="text-[10px] text-muted-foreground">Done</p>
        </div>
        <div className="border-x px-1">
          <p className="truncate font-semibold text-xs">{formatPkr(summary.lifetimeSpend.amountMinor)}</p>
          <p className="text-[10px] text-muted-foreground">Spend</p>
        </div>
        <div>
          <p className="font-semibold text-xs">{summary.returnedOrderCount}</p>
          <p className="text-[10px] text-muted-foreground">Returns</p>
        </div>
      </div>

      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>{orderCountLabel(summary.totalOrderCount, summary.completedOrderCount)}</span>
        <span>{summary.lastOrderAt ? format(parseISO(summary.lastOrderAt), "MMM d") : "—"}</span>
      </div>

      {riskNotes.length > 0 ? (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-2.5 text-xs">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
          <p className="text-destructive">{riskNotes[0].body}</p>
        </div>
      ) : null}

      {recentOrders.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <p className="font-medium text-[11px] text-muted-foreground">Recent orders</p>
          <ul className="flex flex-col gap-1.5">
            {recentOrders.slice(0, 3).map((order) => (
              <li
                key={order.id}
                className="flex items-center justify-between gap-2 rounded-md border bg-card px-2.5 py-1.5 text-xs"
              >
                <Link href={`/dashboard/orders/${order.id}`} className="font-medium hover:underline">
                  {shortOrderId(order.id)}
                </Link>
                <OrderStatusBadge status={order.status} />
                <span className="text-muted-foreground">{formatPkr(order.total.amountMinor)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <Button asChild variant="outline" size="sm" className="h-7 w-full text-xs">
        <Link href={customerProfileHref({ customerId: customer.id })}>
          Customer profile
          <ExternalLink className="ml-1 size-3" />
        </Link>
      </Button>
    </div>
  );
}
