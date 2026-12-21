"use client";

import Link from "next/link";
import { Archive, ArrowUpFromLine, Boxes, Edit3, Eye, Layers, Package, Store } from "lucide-react";
import { siShopify, siWoo } from "simple-icons";
import type { Category, ProductListItem } from "@pakcommerce/shared";

import { SimpleIcon } from "@/components/simple-icon";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ProductStoreLinkInfo } from "@/lib/api/stores";
import { formatPkr } from "@/lib/currency";
import { cn } from "@/lib/utils";

interface ProductTableProps {
  products: ProductListItem[];
  categories: Category[];
  storeLinksByProduct: Record<string, ProductStoreLinkInfo[]>;
  syncingProductId: string | null;
  onSyncProduct: (product: ProductListItem) => void;
  onAdjustStock: (product: ProductListItem) => void;
  onEdit: (product: ProductListItem) => void;
  onArchive: (product: ProductListItem) => void;
}

function renderStoreBadges(links: ProductStoreLinkInfo[]) {
  if (links.length === 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
        <Store className="size-3" />
        PakCommerce
      </span>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1">
      {links.map((link) => {
        const suffix = link.hasConflict
          ? " · Conflict"
          : !link.syncEnabled
            ? " · Paused"
            : "";
        const title = link.hasConflict
          ? `${link.storeName}: open stock conflict — resolve before pushing`
          : !link.syncEnabled
            ? `${link.storeName}: auto stock updates paused`
            : `Listed on ${link.storeName} (${link.provider})`;

        if (link.provider === "shopify") {
          return (
            <span
              key={link.storeId}
              title={title}
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                link.hasConflict
                  ? "border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300"
                  : !link.syncEnabled
                    ? "border-border bg-muted text-muted-foreground"
                    : "border-emerald-600/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
              )}
            >
              <SimpleIcon icon={siShopify} className="size-3" />
              Shopify{suffix}
            </span>
          );
        }
        if (link.provider === "woocommerce") {
          return (
            <span
              key={link.storeId}
              title={title}
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                link.hasConflict
                  ? "border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300"
                  : !link.syncEnabled
                    ? "border-border bg-muted text-muted-foreground"
                    : "border-violet-600/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
              )}
            >
              <SimpleIcon icon={siWoo} className="size-3" />
              Woo{suffix}
            </span>
          );
        }
        return (
          <span
            key={link.storeId}
            title={title}
            className="inline-flex items-center gap-1 rounded-full border border-sky-600/30 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-300"
          >
            <Store className="size-3" />
            Demo{suffix}
          </span>
        );
      })}
    </div>
  );
}

function renderSolidStatusBadge(status: string) {
  switch (status) {
    case "active":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-bold text-white shadow-2xs">
          <span className="size-1.5 rounded-full bg-white" />
          Live
        </span>
      );
    case "draft":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-800 dark:bg-zinc-700 px-2.5 py-0.5 text-[11px] font-bold text-zinc-100 shadow-2xs">
          <span className="size-1.5 rounded-full bg-zinc-400" />
          Draft
        </span>
      );
    case "archived":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-0.5 text-[11px] font-bold text-white shadow-2xs">
          <span className="size-1.5 rounded-full bg-white" />
          Archived
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-700 px-2.5 py-0.5 text-[11px] font-bold text-white shadow-2xs">
          {status}
        </span>
      );
  }
}

function renderSolidInventoryBadge(state: string) {
  switch (state) {
    case "in_stock":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-600/30 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
          <span className="size-1.5 rounded-full bg-emerald-600" />
          In Stock
        </span>
      );
    case "low_stock":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/20 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 dark:text-amber-300">
          <span className="size-1.5 rounded-full bg-amber-500" />
          Low Stock
        </span>
      );
    case "out_of_stock":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-0.5 text-[11px] font-bold text-white shadow-2xs">
          <span className="size-1.5 rounded-full bg-white" />
          Out of Stock
        </span>
      );
    case "untracked":
    default:
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
          Untracked
        </span>
      );
  }
}

export function ProductTable({
  products,
  categories,
  storeLinksByProduct,
  syncingProductId,
  onSyncProduct,
  onAdjustStock,
  onEdit,
  onArchive,
}: ProductTableProps) {
  const categoryById = new Map(categories.map((c) => [c.id, c]));
  const formatCategoryLabel = (categoryId: string): string | null => {
    const cat = categoryById.get(categoryId);
    if (!cat) return null;
    if (cat.parentId) {
      const parent = categoryById.get(cat.parentId);
      if (parent) return `${parent.name} › ${cat.name}`;
    }
    return cat.name;
  };

  return (
    <div className="rounded-xl border bg-card/60 backdrop-blur-xs shadow-2xs overflow-x-auto">
      <Table>
        <TableHeader className="bg-muted/40 text-xs">
          <TableRow>
            <TableHead className="min-w-[220px] max-w-[300px] font-semibold text-foreground">Product</TableHead>
            <TableHead className="font-semibold text-foreground">Status</TableHead>
            <TableHead className="font-semibold text-foreground">Price</TableHead>
            <TableHead className="font-semibold text-foreground">Variants</TableHead>
            <TableHead className="font-semibold text-foreground">Inventory</TableHead>
            <TableHead className="font-semibold text-foreground">Source</TableHead>
            <TableHead className="w-[168px] text-right font-semibold text-foreground">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {products.map((product) => {
            const isSinglePrice = product.priceRange.min.amountMinor === product.priceRange.max.amountMinor;
            const priceLabel = isSinglePrice
              ? formatPkr(product.priceRange.min.amountMinor)
              : `${formatPkr(product.priceRange.min.amountMinor)} – ${formatPkr(product.priceRange.max.amountMinor)}`;

            return (
              <TableRow
                key={product.id}
                className="group hover:bg-muted/30 transition-colors cursor-pointer"
                onClick={(e) => {
                  // If not clicking an action button, navigate to details
                  if ((e.target as HTMLElement).closest("button") || (e.target as HTMLElement).closest("a")) return;
                  onEdit(product);
                }}
              >
                {/* Product Column (Polaris Index Row) */}
                <TableCell>
                  <div className="flex items-center gap-3">
                    {product.primaryImage?.url ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={product.primaryImage.url}
                        alt={product.title}
                        className="size-11 shrink-0 rounded-xl object-cover border border-border transition-transform group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary border border-primary/15 transition-transform group-hover:scale-105">
                        <Package className="size-5" />
                      </div>
                    )}
                    <div className="flex flex-col min-w-0">
                      <Link
                        href={`/dashboard/products/${product.id}`}
                        className="font-semibold text-foreground hover:text-primary transition-colors truncate max-w-[260px] text-sm"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {product.title}
                      </Link>
                      
                      <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                        <span className="font-mono text-[11px] text-muted-foreground truncate max-w-[160px]">
                          {product.slug}
                        </span>
                        {product.categoryIds && product.categoryIds.length > 0 ? (() => {
                          const label = formatCategoryLabel(product.categoryIds[0]);
                          if (!label) return null;
                          return (
                            <span className="text-[10px] border border-border bg-background text-foreground/80 px-1.5 py-0.2 rounded font-medium">
                              {label}
                              {product.categoryIds.length > 1 ? ` +${product.categoryIds.length - 1}` : ""}
                            </span>
                          );
                        })() : null}
                        {product.tags && product.tags.length > 0 ? (
                          <span className="text-[10px] bg-muted/80 text-muted-foreground px-1.5 py-0.2 rounded font-medium">
                            #{product.tags[0]}
                            {product.tags.length > 1 ? ` +${product.tags.length - 1}` : ""}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </TableCell>

                {/* Status Column */}
                <TableCell>
                  {renderSolidStatusBadge(product.status)}
                </TableCell>

                {/* Price Column */}
                <TableCell>
                  <span className="font-semibold text-foreground text-sm">{priceLabel}</span>
                </TableCell>

                {/* Variants Column */}
                <TableCell>
                  <div className="flex items-center gap-1.5 text-muted-foreground text-xs font-medium">
                    <Layers className="size-3.5 text-primary" />
                    <span>
                      {product.variantCount} {product.variantCount === 1 ? "variant" : "variants"}
                    </span>
                  </div>
                </TableCell>

                {/* Stock Status Column */}
                <TableCell>
                  {renderSolidInventoryBadge(product.inventoryState)}
                </TableCell>

                {/* Real Source / Connected Store Badges */}
                <TableCell>
                  {renderStoreBadges(storeLinksByProduct[product.id] ?? [])}
                </TableCell>

                {/* Actions Column */}
                <TableCell className="text-right">
                  <div className="flex items-center justify-end gap-1">
                    {(() => {
                      const links = storeLinksByProduct[product.id] ?? [];
                      const isUntracked = product.inventoryState === "untracked";
                      const hasEnabledLink = links.some((l) => l.syncEnabled && !l.hasConflict);
                      const hasConflict = links.some((l) => l.hasConflict);
                      return (
                        <>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-8 text-muted-foreground hover:text-foreground hover:bg-muted"
                            onClick={(e) => {
                              e.stopPropagation();
                              onAdjustStock(product);
                            }}
                            title={isUntracked ? "Turn on tracking & set stock" : "Update stock quantity"}
                            aria-label={`Update stock for ${product.title}`}
                          >
                            <Boxes className="size-3.5" />
                          </Button>
                          {links.length > 0 ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              className={cn(
                                "size-8 text-muted-foreground",
                                !isUntracked && hasEnabledLink
                                  ? "hover:text-emerald-600 hover:bg-emerald-500/10"
                                  : "opacity-50",
                              )}
                              disabled={syncingProductId === product.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (isUntracked) {
                                  onAdjustStock(product);
                                  return;
                                }
                                onSyncProduct(product);
                              }}
                              title={
                                isUntracked
                                  ? "Stock is untracked — click to set a count first"
                                  : hasConflict
                                    ? "Open stock conflict — resolve before sending stock"
                                    : !hasEnabledLink
                                      ? "Stock updates are paused on connected stores"
                                      : "Send stock now to connected stores"
                              }
                              aria-label={`Send stock for ${product.title} now`}
                            >
                              <ArrowUpFromLine
                                className={cn("size-3.5", syncingProductId === product.id && "animate-pulse")}
                              />
                            </Button>
                          ) : null}
                        </>
                      );
                    })()}
                    <Button
                      asChild
                      variant="ghost"
                      size="icon"
                      className="size-8 text-muted-foreground hover:text-primary hover:bg-primary/10"
                      title="View Full Detail Page"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Link href={`/dashboard/products/${product.id}`}>
                        <Eye className="size-4" />
                      </Link>
                    </Button>

                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8 text-muted-foreground hover:text-foreground hover:bg-muted"
                      onClick={(e) => {
                        e.stopPropagation();
                        onEdit(product);
                      }}
                      title="Quick Edit in Studio"
                    >
                      <Edit3 className="size-4" />
                    </Button>

                    {product.status !== "archived" ? (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                        onClick={(e) => {
                          e.stopPropagation();
                          onArchive(product);
                        }}
                        title="Archive Product"
                      >
                        <Archive className="size-4" />
                      </Button>
                    ) : null}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
