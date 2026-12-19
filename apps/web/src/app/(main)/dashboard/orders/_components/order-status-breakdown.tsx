"use client";

import Link from "next/link";
import { ArrowRight, CheckCircle, Clock, Package, PackageCheck, PackageX, Truck } from "lucide-react";
import type { OrderStatus } from "@pakcommerce/shared";

import { Badge } from "@/components/ui/badge";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/dashboard/empty-state";
import type { OrdersReport } from "@/lib/api/orders-report";

const STATUS_META: Record<OrderStatus, { label: string; icon: typeof Clock; color: string }> = {
  draft: { label: "Draft", icon: Clock, color: "bg-yellow-500" },
  confirmed: { label: "Confirmed", icon: CheckCircle, color: "bg-blue-500" },
  shipped: { label: "Shipped", icon: Truck, color: "bg-purple-500" },
  delivered: { label: "Delivered", icon: PackageCheck, color: "bg-green-500" },
  returned: { label: "Returned", icon: Package, color: "bg-orange-500" },
  cancelled: { label: "Cancelled", icon: PackageX, color: "bg-destructive" },
};

export function OrderStatusBreakdown({ report }: { report: OrdersReport }) {
  const totalInBreakdown = report.statusBreakdown.reduce((sum, item) => sum + item.count, 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <Package className="size-4 text-muted-foreground" />
          Order Status Breakdown
        </CardTitle>
        <CardAction>
          <Link href="/dashboard/orders" className="flex items-center gap-1 text-muted-foreground text-xs">
            View All Orders <ArrowRight className="size-4" />
          </Link>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-4">
        {report.totalOrders === 0 ? (
          <EmptyState
            title="No orders yet"
            description="Orders appear here once they are created from the dashboard, WhatsApp, or a connected store."
            className="py-10"
          />
        ) : (
          <>
            <div className="flex items-center justify-between">
              <div>
                <div className="text-2xl font-semibold leading-none tracking-tight">
                  {report.totalOrders.toLocaleString()}
                </div>
                <div className="text-muted-foreground text-xs">Total Orders</div>
              </div>
              <Badge variant="outline" className="text-[10px]">
                {report.deliveredPercentage.toFixed(1)}% delivered
              </Badge>
            </div>

            <div className="space-y-2.5">
              {report.statusBreakdown.map((item) => {
                const meta = STATUS_META[item.status];
                const Icon = meta.icon;
                const share = totalInBreakdown > 0 ? (item.count / totalInBreakdown) * 100 : 0;

                return (
                  <div key={item.status} className="space-y-0.5">
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <Icon className="size-3.5 text-muted-foreground" />
                        <span className="font-medium">{meta.label}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{item.count.toLocaleString()}</span>
                        <span className="text-muted-foreground">({share.toFixed(1)}%)</span>
                      </div>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <div className={`h-full rounded-full ${meta.color}`} style={{ width: `${share}%` }} />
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
