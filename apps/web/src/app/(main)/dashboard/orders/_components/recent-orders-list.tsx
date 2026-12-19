"use client";

import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { ArrowRight, ShoppingBag } from "lucide-react";

import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/dashboard/empty-state";
import type { OrdersReport } from "@/lib/api/orders-report";
import { formatPkr } from "@/lib/currency";

import { ORDER_CHANNEL_LABELS, OrderStatusBadge, shortOrderId } from "./order-badges";

export function RecentOrdersList({ report }: { report: OrdersReport }) {
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <ShoppingBag className="size-4 text-muted-foreground" />
          Recent Orders
        </CardTitle>
        <CardAction>
          <Link href="/dashboard/orders" className="flex items-center gap-1 text-muted-foreground text-xs">
            View All Orders <ArrowRight className="size-4" />
          </Link>
        </CardAction>
      </CardHeader>
      <CardContent>
        {report.recentOrders.length === 0 ? (
          <EmptyState
            title="No orders yet"
            description="New orders from any channel will show up here."
            className="py-10"
          />
        ) : (
          <div className="flex flex-col divide-y divide-border">
            {report.recentOrders.map((order) => (
              <Link
                key={order.id}
                href={`/dashboard/orders/${order.id}`}
                className="-mx-2 flex items-center justify-between gap-3 rounded-md px-2 py-3 transition-colors first:pt-0 last:pb-0 hover:bg-muted/50"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-sm">{shortOrderId(order.id)}</span>
                    <OrderStatusBadge status={order.status} />
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-muted-foreground text-xs">
                    <span>{order.customerName}</span>
                    <span>•</span>
                    <span>{ORDER_CHANNEL_LABELS[order.channel]}</span>
                    <span>•</span>
                    <span>{formatDistanceToNow(new Date(order.createdAt), { addSuffix: true })}</span>
                  </div>
                </div>
                <div className="text-right font-semibold text-sm">{formatPkr(order.total.amountMinor)}</div>
              </Link>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
