"use client";

import Link from "next/link";
import { AlertTriangle, ArrowRight } from "lucide-react";
import type { ProductListItem } from "@pakcommerce/shared";

import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/dashboard/empty-state";
import { StatusBadge } from "@/components/dashboard/status-badge";

interface LowStockAlertsProps {
  items: ProductListItem[];
  total: number;
}

export function LowStockAlerts({ items, total }: LowStockAlertsProps) {
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <AlertTriangle className="size-4 text-yellow-500" />
          Low Stock Alerts
        </CardTitle>
        <CardAction>
          <Link href="/dashboard/products" className="flex items-center gap-1 text-muted-foreground text-xs">
            View Products <ArrowRight className="size-4" />
          </Link>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-4">
        {items.length === 0 ? (
          <EmptyState
            title="All stocked up"
            description="No products are low or out of stock right now."
            className="py-10"
          />
        ) : (
          <>
            {items.map((item) => (
              <div
                key={item.id}
                className="flex items-start justify-between gap-3 border-b pb-3 last:border-0 last:pb-0"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <Link
                    href={`/dashboard/products/${item.id}`}
                    className="truncate font-medium text-sm leading-none hover:underline"
                  >
                    {item.title}
                  </Link>
                  <span className="text-muted-foreground text-xs">
                    {item.variantCount} variant{item.variantCount === 1 ? "" : "s"}
                  </span>
                </div>
                <StatusBadge
                  label={item.inventoryState === "out_of_stock" ? "Out of stock" : "Low stock"}
                  tone={item.inventoryState === "out_of_stock" ? "danger" : "warning"}
                />
              </div>
            ))}
            {total > items.length ? (
              <p className="text-muted-foreground text-xs">
                Showing {items.length} of {total.toLocaleString()} low or out-of-stock products.
              </p>
            ) : null}
            <Button asChild variant="outline" size="sm" className="w-full text-xs">
              <Link href="/dashboard/products">Open Products</Link>
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
