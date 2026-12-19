"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { InventoryState, ProductListItem } from "@pakcommerce/shared";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/dashboard/empty-state";
import { formatPkr } from "@/lib/currency";

const STATE_META: Record<InventoryState, { label: string; dot: string }> = {
  in_stock: { label: "In stock", dot: "bg-green-500" },
  low_stock: { label: "Low stock", dot: "bg-yellow-500" },
  out_of_stock: { label: "Out of stock", dot: "bg-destructive" },
  untracked: { label: "Untracked", dot: "bg-muted-foreground" },
};

function priceRange(product: ProductListItem): string {
  const min = formatPkr(product.priceRange.min.amountMinor);
  const max = formatPkr(product.priceRange.max.amountMinor);
  return min === max ? min : `${min} – ${max}`;
}

export function InventoryStockLevels({ items, total }: { items: ProductListItem[]; total: number }) {
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="text-sm">Stock Levels by Product</CardTitle>
        <CardAction>
          <Link href="/dashboard/products" className="flex items-center gap-1 text-muted-foreground text-xs">
            View All Products <ArrowRight className="size-4" />
          </Link>
        </CardAction>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <EmptyState
            title="No products yet"
            description="Add products to start tracking their inventory state."
            action={
              <Button asChild size="sm" variant="outline">
                <Link href="/dashboard/products">Go to Products</Link>
              </Button>
            }
            className="py-10"
          />
        ) : (
          <div className="space-y-4">
            {total > items.length ? (
              <p className="text-muted-foreground text-xs">
                Showing the latest {items.length} of {total.toLocaleString()} products.
              </p>
            ) : null}
            {items.map((product) => {
              const meta = STATE_META[product.inventoryState];
              return (
                <Link
                  key={product.id}
                  href={`/dashboard/products/${product.id}`}
                  className="-mx-2 block space-y-1.5 rounded-md border-b px-2 pb-3 transition-colors last:border-0 last:pb-0 hover:bg-muted/40"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-medium text-sm">{product.title}</span>
                      <Badge variant="outline" className="shrink-0 text-[10px] font-mono">
                        {product.variantCount} variant{product.variantCount === 1 ? "" : "s"}
                      </Badge>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className={`block size-2 rounded-full ${meta.dot}`} />
                      <span className="text-muted-foreground text-xs">{meta.label}</span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">{product.slug}</span>
                    <span className="font-medium">{priceRange(product)}</span>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
