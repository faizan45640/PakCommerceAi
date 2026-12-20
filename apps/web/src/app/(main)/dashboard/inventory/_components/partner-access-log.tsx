"use client";

import * as React from "react";
import { Download, Handshake, Users } from "lucide-react";
import type { StoreSummary } from "@pakcommerce/shared";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/dashboard/empty-state";
import {
  fetchPartnerAccessLog,
  fetchPartnerCatalog,
  importPartnerProductApi,
  type PartnerAccessLogEntry,
  type PartnerCatalogShare,
} from "@/lib/api/stores";

interface PartnerAccessLogProps {
  workspaceId: string;
  stores: StoreSummary[];
}

const ACTION_LABELS: Record<PartnerAccessLogEntry["action"], string> = {
  view_catalog: "Viewed catalog",
  import_product: "Imported product",
  publish_product: "Published to store",
};

export function PartnerAccessLog({ workspaceId, stores }: PartnerAccessLogProps) {
  const [shares, setShares] = React.useState<PartnerCatalogShare[]>([]);
  const [logs, setLogs] = React.useState<PartnerAccessLogEntry[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [busyKey, setBusyKey] = React.useState<string | null>(null);
  const [targetStoreId, setTargetStoreId] = React.useState<string>("");
  const [tick, setTick] = React.useState(0);

  const effectiveStoreId = targetStoreId;

  React.useEffect(() => {
    let ignore = false;
    Promise.all([
      fetchPartnerCatalog(workspaceId).catch(() => [] as PartnerCatalogShare[]),
      fetchPartnerAccessLog(workspaceId).catch(() => [] as PartnerAccessLogEntry[]),
    ])
      .then(([catalog, accessLog]) => {
        if (ignore) return;
        setShares(catalog);
        setLogs(accessLog);
      })
      .catch((err: unknown) => {
        if (!ignore) setError(err instanceof Error ? err.message : "Could not load partner data.");
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [workspaceId, tick]);

  async function handleImport(shareId: string, productId: string) {
    const key = `${shareId}:${productId}`;
    setBusyKey(key);
    try {
      const result = await importPartnerProductApi({
        workspaceId,
        shareId,
        productId,
        ...(effectiveStoreId ? { storeId: effectiveStoreId } : {}),
      });
      toast.success(
        result.created
          ? result.publishedStoreId
            ? "Imported and published to your store."
            : "Imported into your catalog."
          : result.publishedStoreId
            ? "Published the linked product to your store."
            : "This product is already linked in your catalog.",
      );
      setTick((value) => value + 1);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Could not import the shared product.");
    } finally {
      setBusyKey(null);
    }
  }

  const sharedProducts = shares.flatMap((share) =>
    share.products.map((product) => ({ share, product })),
  );

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <Users className="size-4 text-muted-foreground" />
          Partner Catalog & Access
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {loading ? (
          <p className="text-muted-foreground text-sm">Loading partner catalog…</p>
        ) : error ? (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : (
          <>
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">Shared with you</p>
                {sharedProducts.length > 0 && stores.length > 0 ? (
                  <label className="flex items-center gap-2 text-xs">
                    <span className="text-muted-foreground">Publish to</span>
                    <select
                      aria-label="Target store for imported products"
                      className="border-input bg-background h-8 rounded-md border px-2 text-xs"
                      value={effectiveStoreId}
                      onChange={(event) => setTargetStoreId(event.target.value)}
                    >
                      <option value="">My catalog only</option>
                      {stores
                        .filter((store) => store.status === "connected")
                        .map((store) => (
                          <option key={store.id} value={store.id}>
                            {store.name}
                          </option>
                        ))}
                    </select>
                  </label>
                ) : null}
              </div>

              {sharedProducts.length === 0 ? (
                <EmptyState
                  title="No partner catalogs shared with you"
                  description="When a partner shares a product, category, or catalog with your email, it appears here to import."
                  className="border-0 py-6"
                />
              ) : (
                <ul className="divide-y text-sm">
                  {sharedProducts.map(({ share, product }) => {
                    const key = `${share.shareId}:${product.id}`;
                    const stock = product.variants.reduce(
                      (sum, variant) => sum + (variant.quantityOnHand ?? 0),
                      0,
                    );
                    return (
                      <li key={key} className="flex items-center justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate font-medium">{product.title}</p>
                          <p className="text-muted-foreground truncate text-xs">
                            {product.variants.length} option{product.variants.length === 1 ? "" : "s"} ·{" "}
                            {stock} in stock
                          </p>
                          <div className="mt-1 flex flex-wrap gap-1.5">
                            <Badge variant="outline">
                              {share.permission === "auto_sync" ? "Auto-sync" : "View only"}
                            </Badge>
                            {product.linkedPartnerProductId ? (
                              <Badge variant="secondary">Linked in your catalog</Badge>
                            ) : null}
                          </div>
                        </div>
                        {share.permission === "auto_sync" ? (
                          <Button
                            size="sm"
                            variant={product.linkedPartnerProductId ? "outline" : "default"}
                            disabled={busyKey === key}
                            onClick={() => void handleImport(share.shareId, product.id)}
                          >
                            <Download className="size-4" />
                            {busyKey === key
                              ? "Working…"
                              : product.linkedPartnerProductId && effectiveStoreId
                                ? "Publish"
                                : product.linkedPartnerProductId
                                  ? "Linked"
                                  : "Import"}
                          </Button>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <p className="flex items-center gap-1.5 text-sm font-medium">
                <Handshake className="size-4 text-muted-foreground" />
                Recent access to your shares
              </p>
              {logs.length === 0 ? (
                <p className="text-muted-foreground text-xs">
                  No partner has accessed your shared catalog yet.
                </p>
              ) : (
                <ul className="divide-y text-xs">
                  {logs.slice(0, 8).map((entry) => (
                    <li key={entry.id} className="flex items-center justify-between gap-2 py-2">
                      <span className="truncate">{entry.partner_email}</span>
                      <span className="text-muted-foreground shrink-0">
                        {ACTION_LABELS[entry.action]} ·{" "}
                        {new Date(entry.created_at).toLocaleDateString()}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
