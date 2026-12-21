"use client";

import Link from "next/link";
import { ArrowRight, ArrowUpFromLine, Boxes } from "lucide-react";
import type { InventoryState, ProductListItem } from "@pakcommerce/shared";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/dashboard/empty-state";
import type { ProductStoreLinkInfo } from "@/lib/api/stores";
import { formatPkr } from "@/lib/currency";
import { cn } from "@/lib/utils";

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

interface InventoryStockLevelsProps {
  items: ProductListItem[];
  total: number;
  storeLinksByProduct: Record<string, ProductStoreLinkInfo[]>;
  syncingProductId: string | null;
  onAdjustStock: (product: ProductListItem) => void;
  onSyncProduct: (product: ProductListItem) => void;
}

export function InventoryStockLevels({
  items,
  total,
  storeLinksByProduct,
  syncingProductId,
  onAdjustStock,
  onSyncProduct,
}: InventoryStockLevelsProps) {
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
          <div className="space-y-3">
            {total > items.length ? (
              <p className="text-muted-foreground text-xs">
                Showing the latest {items.length} of {total.toLocaleString()} products.
              </p>
            ) : null}
            {items.map((product) => {
              const meta = STATE_META[product.inventoryState];
              const links = storeLinksByProduct[product.id] ?? [];
              const isUntracked = product.inventoryState === "untracked";
              const hasEnabledLink = links.some((l) => l.syncEnabled && !l.hasConflict);
              const hasConflict = links.some((l) => l.hasConflict);

              return (
                <div
                  key={product.id}
                  className="-mx-2 space-y-2 rounded-md border-b px-2 pb-3 transition-colors last:border-0 last:pb-0 hover:bg-muted/30"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <Link
                        href={`/dashboard/products/${product.id}`}
                        className="truncate font-medium text-sm hover:underline"
                      >
                        {product.title}
                      </Link>
                      <Badge variant="outline" className="shrink-0 font-mono text-[10px]">
                        {product.variantCount} variant{product.variantCount === 1 ? "" : "s"}
                      </Badge>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className={`block size-2 rounded-full ${meta.dot}`} />
                      <span className="text-muted-foreground text-xs">{meta.label}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
                      <span className="font-medium text-foreground">{priceRange(product)}</span>
                      {links.map((link) => (
                        <Badge
                          key={link.storeId}
                          variant={link.hasConflict ? "secondary" : "outline"}
                          className={cn(
                            "text-[10px] font-normal",
                            link.hasConflict && "bg-amber-500/15 text-amber-800 dark:text-amber-300",
                            !link.syncEnabled && !link.hasConflict && "opacity-60",
                          )}
                        >
                          {link.storeName}
                          {link.hasConflict ? " · Conflict" : !link.syncEnabled ? " · Paused" : ""}
                        </Badge>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 px-2.5 text-[11px]"
                        onClick={() => onAdjustStock(product)}
                      >
                        <Boxes className="size-3" />
                        {isUntracked ? "Track stock" : "Adjust"}
                      </Button>
                      {links.length > 0 ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 gap-1 px-2 text-[11px]"
                          disabled={syncingProductId === product.id}
                          title={
                            isUntracked
                              ? "Set a stock count first"
                              : hasConflict
                                ? "Resolve the open conflict first"
                                : !hasEnabledLink
                                  ? "Stock updates are paused on connected stores"
                                  : "Send current stock to connected stores"
                          }
                          onClick={() => {
                            if (isUntracked) {
                              onAdjustStock(product);
                              return;
                            }
                            onSyncProduct(product);
                          }}
                        >
                          <ArrowUpFromLine
                            className={cn("size-3", syncingProductId === product.id && "animate-pulse")}
                          />
                          Send
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
