"use client";

import * as React from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { ArrowRight, CheckCircle, Clock, User } from "lucide-react";
import type { OrderListItemWithAi } from "@/lib/api/orders";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/dashboard/empty-state";
import { ApiRequestError } from "@/lib/api/api-client";
import { transitionOrder } from "@/lib/api/orders";
import { formatPkr } from "@/lib/currency";

import { OrderChannelBadge, shortOrderId } from "../../orders/_components/order-badges";

interface DraftOrdersQueueProps {
  workspaceId: string;
  orders: OrderListItemWithAi[];
  total: number;
  onChanged: () => void;
}

export function DraftOrdersQueue({ workspaceId, orders, total, onChanged }: DraftOrdersQueueProps) {
  const [busyId, setBusyId] = React.useState<string | null>(null);

  async function transition(orderId: string, toStatus: "confirmed" | "cancelled") {
    if (busyId) return;
    setBusyId(orderId);
    try {
      await transitionOrder(workspaceId, orderId, toStatus);
      toast.success(toStatus === "confirmed" ? "Order approved and confirmed" : "Draft order cancelled");
      onChanged();
    } catch (err: unknown) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not update the order.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <Clock className="size-4 text-muted-foreground" />
          Draft Orders Awaiting Approval
        </CardTitle>
        <CardAction>
          <Link href="/dashboard/orders" className="flex items-center gap-1 text-muted-foreground text-xs">
            View All <ArrowRight className="size-4" />
          </Link>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-4">
        {orders.length === 0 ? (
          <EmptyState
            icon={<CheckCircle className="size-5" />}
            title="No draft orders waiting for approval"
            description="AI draft orders and manual drafts appear here until you confirm or cancel them."
            className="py-10"
          />
        ) : (
          <>
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{total.toLocaleString()} order{total === 1 ? "" : "s"} need review</span>
              <span className="flex items-center gap-1">
                <Clock className="size-3" />
                Newest first
              </span>
            </div>

            <div className="flex flex-col divide-y divide-border">
              {orders.map((order) => {
                const busy = busyId === order.id;
                return (
                  <div key={order.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-sm">{shortOrderId(order.id)}</span>
                          <OrderChannelBadge channel={order.channel} />
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-muted-foreground text-xs">
                          <User className="size-3" />
                          <span>{order.customerName}</span>
                          <span>•</span>
                          <span>{order.customerCity}</span>
                          <span>•</span>
                          <span>{order.itemCount} item{order.itemCount === 1 ? "" : "s"}</span>
                          <span>•</span>
                          <span>{formatDistanceToNow(new Date(order.createdAt), { addSuffix: true })}</span>
                        </div>
                      </div>
                      <div className="text-right font-semibold text-sm">{formatPkr(order.total.amountMinor)}</div>
                    </div>
                    <div className="mt-2 flex gap-2">
                      <Button
                        size="sm"
                        className="h-7 flex-1 text-xs"
                        disabled={busy}
                        onClick={() => void transition(order.id, "confirmed")}
                      >
                        <CheckCircle className="size-3" />
                        {busy ? "Saving…" : "Approve"}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 flex-1 text-xs"
                        disabled={busy}
                        onClick={() => void transition(order.id, "cancelled")}
                      >
                        Cancel
                      </Button>
                      <Button asChild size="sm" variant="outline" className="h-7 text-xs">
                        <Link href={`/dashboard/orders/${order.id}`}>Review</Link>
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
