"use client";

import * as React from "react";
import Link from "next/link";
import { Download, Eye, Inbox, Upload } from "lucide-react";
import type { StoreSummary } from "@pakcommerce/shared";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { ApiRequestError } from "@/lib/api/api-client";
import {
  fetchPartnerCatalog,
  importPartnerProductApi,
  type PartnerCatalogProduct,
  type PartnerCatalogShare,
} from "@/lib/api/stores";
import { formatPkr } from "@/lib/currency";
import {
  PARTNER_PERMISSION_COPY,
  catalogImportMessage,
  shareScopeLabel,
  storeListingMessage,
} from "@/lib/store-sync/partner-copy";

interface SharedWithYouProps {
  workspaceId: string;
  stores: StoreSummary[];
}

interface ListingTarget {
  share: PartnerCatalogShare;
  product: PartnerCatalogProduct;
}

function stockOf(product: PartnerCatalogProduct): string {
  const tracked = product.variants.filter((v) => v.trackInventory && v.quantityOnHand !== null);
  if (tracked.length === 0) return "stock not counted";
  return `${tracked.reduce((sum, v) => sum + (v.quantityOnHand ?? 0), 0)} in stock`;
}

function priceOf(product: PartnerCatalogProduct): string | null {
  const prices = product.variants.map((v) => v.priceAmountMinor);
  if (prices.length === 0) return null;
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  return low === high ? formatPkr(low) : `${formatPkr(low)} – ${formatPkr(high)}`;
}

/** Incoming: products other sellers share with you. Copying and listing are separate, deliberate steps. */
export function SharedWithYouCard({ workspaceId, stores }: SharedWithYouProps) {
  const [shares, setShares] = React.useState<PartnerCatalogShare[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const [busyKey, setBusyKey] = React.useState<string | null>(null);
  const [listing, setListing] = React.useState<ListingTarget | null>(null);
  const [listingStoreId, setListingStoreId] = React.useState("");

  const connectedStores = stores.filter((store) => store.status === "connected");

  React.useEffect(() => {
    let ignore = false;
    fetchPartnerCatalog(workspaceId)
      .then((rows) => {
        if (ignore) return;
        setShares(rows);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!ignore) setError(err instanceof Error ? err.message : "Could not load products shared with you.");
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [workspaceId, attempt]);

  function markLinked(shareId: string, productId: string, partnerProductId: string) {
    setShares((prev) =>
      prev.map((share) =>
        share.shareId !== shareId
          ? share
          : {
              ...share,
              products: share.products.map((p) =>
                p.id === productId ? { ...p, linkedPartnerProductId: partnerProductId } : p,
              ),
            },
      ),
    );
  }

  async function addToCatalog(share: PartnerCatalogShare, product: PartnerCatalogProduct) {
    const key = `${share.shareId}:${product.id}`;
    setBusyKey(key);
    try {
      // No storeId: this only ever copies into the catalog. Listing is its own step.
      const result = await importPartnerProductApi({ workspaceId, shareId: share.shareId, productId: product.id });
      markLinked(share.shareId, product.id, result.partnerProductId);
      toast.success(catalogImportMessage(result));
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not add the product to your catalog.");
    } finally {
      setBusyKey(null);
    }
  }

  function openListing(target: ListingTarget) {
    setListing(target);
    setListingStoreId(connectedStores[0]?.id ?? "");
  }

  async function confirmListing() {
    if (!listing || !listingStoreId) return;
    const store = connectedStores.find((s) => s.id === listingStoreId);
    const key = `${listing.share.shareId}:${listing.product.id}`;
    setBusyKey(key);
    try {
      const result = await importPartnerProductApi({
        workspaceId,
        shareId: listing.share.shareId,
        productId: listing.product.id,
        storeId: listingStoreId,
      });
      toast.success(storeListingMessage(result, store?.name ?? "your store"));
      setListing(null);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not list the product.");
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <Card className="h-full">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Inbox className="size-4 text-muted-foreground" />
          Shared with you
        </CardTitle>
        <CardDescription className="text-xs">
          Products other sellers share with your email. Adding one copies it into your catalog only. It goes on a store
          only when you list it.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {loading ? (
          <div className="h-16 animate-pulse rounded-lg bg-muted" />
        ) : error ? (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <p role="alert" className="text-destructive">
              {error}
            </p>
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setAttempt((v) => v + 1)}>
              Try again
            </Button>
          </div>
        ) : shares.length === 0 ? (
          <p className="text-muted-foreground text-xs">
            Nobody has shared products with you yet. When a partner shares with the email you sign in with, they show up
            here.
          </p>
        ) : (
          shares.map((share) => {
            const canResell = share.permission === "auto_sync";
            return (
              <section key={share.shareId} className="space-y-2 rounded-lg border p-3">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <Badge variant={canResell ? "default" : "secondary"} className="gap-1 text-[10px]">
                    {canResell ? <Download className="size-3" /> : <Eye className="size-3" />}
                    {PARTNER_PERMISSION_COPY[share.permission].label}
                  </Badge>
                  <span className="text-muted-foreground">
                    {shareScopeLabel({ category_id: share.categoryId, product_id: share.productId })} ·{" "}
                    {share.products.length} {share.products.length === 1 ? "product" : "products"}
                  </span>
                </div>
                {!canResell ? (
                  <p className="rounded-md bg-muted/50 p-2 text-[11px] text-muted-foreground">
                    You can look at these products but can&apos;t copy them. Ask your partner for &quot;
                    {PARTNER_PERMISSION_COPY.auto_sync.label}&quot; access if you want to sell them.
                  </p>
                ) : null}

                {share.products.length === 0 ? (
                  <p className="text-muted-foreground text-xs">Nothing in this share right now.</p>
                ) : (
                  <ul className="divide-y text-sm">
                    {share.products.map((product) => {
                      const key = `${share.shareId}:${product.id}`;
                      const busy = busyKey === key;
                      const price = priceOf(product);
                      return (
                        <li key={key} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                          <div className="min-w-0">
                            <p className="truncate font-medium">{product.title}</p>
                            <p className="truncate text-muted-foreground text-xs">
                              {[price, stockOf(product)].filter(Boolean).join(" · ")}
                            </p>
                          </div>

                          {!canResell ? null : product.linkedPartnerProductId ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Button asChild size="sm" variant="ghost" className="h-7 text-xs">
                                <Link href={`/dashboard/products/${product.linkedPartnerProductId}`}>In your catalog</Link>
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 gap-1 text-xs"
                                disabled={busy || connectedStores.length === 0}
                                title={connectedStores.length === 0 ? "Connect a store first" : undefined}
                                onClick={() => openListing({ share, product })}
                              >
                                <Upload className="size-3" />
                                List on a store…
                              </Button>
                            </div>
                          ) : (
                            <Button
                              size="sm"
                              className="h-7 gap-1 text-xs"
                              disabled={busy}
                              onClick={() => void addToCatalog(share, product)}
                            >
                              <Download className="size-3" />
                              {busy ? "Adding…" : "Add to my catalog"}
                            </Button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })
        )}
      </CardContent>

      <Dialog
        open={listing !== null}
        onOpenChange={(open) => {
          if (!open && !busyKey) setListing(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          {listing ? (
            <>
              <DialogHeader>
                <DialogTitle>List {listing.product.title} on a store?</DialogTitle>
                <DialogDescription className="text-xs">
                  This creates a live product on the store you pick, using your copy&apos;s details.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-1.5">
                <Label htmlFor="listing-store" className="text-xs">
                  Store
                </Label>
                <select
                  id="listing-store"
                  value={listingStoreId}
                  onChange={(e) => setListingStoreId(e.target.value)}
                  className="h-8 w-full rounded-md border bg-background px-2.5 text-xs"
                >
                  {connectedStores.map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.name}
                    </option>
                  ))}
                </select>
              </div>
              <p className="text-muted-foreground text-xs">
                Its stock follows your partner&apos;s and goes to the store automatically.
              </p>
              <DialogFooter>
                <Button variant="outline" size="sm" disabled={busyKey !== null} onClick={() => setListing(null)}>
                  Cancel
                </Button>
                <Button size="sm" disabled={busyKey !== null || !listingStoreId} onClick={() => void confirmListing()}>
                  {busyKey ? "Listing…" : "List it"}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
