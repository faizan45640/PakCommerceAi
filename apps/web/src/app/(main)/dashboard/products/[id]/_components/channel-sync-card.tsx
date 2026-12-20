"use client";

import * as React from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { AlertTriangle, CheckCircle2, RefreshCw, Store, Upload } from "lucide-react";
import { siShopify, siWoo } from "simple-icons";
import { toast } from "sonner";

import { SimpleIcon } from "@/components/simple-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { ApiRequestError } from "@/lib/api/api-client";
import {
  fetchProductChannels,
  publishProductToStoreApi,
  resolveStockConflictApi,
  syncSingleProduct,
  toggleProductChannelSync,
  type ProductChannelStatus,
} from "@/lib/api/stores";
import { cn } from "@/lib/utils";

function StoreLogo({ provider }: { provider: ProductChannelStatus["provider"] }) {
  if (provider === "shopify") return <SimpleIcon icon={siShopify} className="size-4" />;
  if (provider === "woocommerce") return <SimpleIcon icon={siWoo} className="size-4" />;
  return <Store className="size-4 text-sky-600" />;
}

interface ChannelSyncCardProps {
  workspaceId: string;
  productId: string;
  onStockChanged?: () => void;
}

export function ChannelSyncCard({ workspaceId, productId, onStockChanged }: ChannelSyncCardProps) {
  const [channels, setChannels] = React.useState<ProductChannelStatus[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [busyStoreId, setBusyStoreId] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    try {
      setChannels(await fetchProductChannels(workspaceId, productId));
    } catch {
      // Keep card quiet if stores aren't set up yet.
    } finally {
      setLoading(false);
    }
  }, [workspaceId, productId]);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(timer);
  }, [load]);

  async function handleToggle(channel: ProductChannelStatus, enabled: boolean) {
    setBusyStoreId(channel.storeId);
    try {
      await toggleProductChannelSync(workspaceId, productId, channel.storeId, enabled);
      setChannels((prev) =>
        prev.map((c) => (c.storeId === channel.storeId ? { ...c, syncEnabled: enabled } : c)),
      );
      toast.success(
        enabled
          ? `Auto-sync turned ON for ${channel.storeName}`
          : `Auto-sync paused for ${channel.storeName}`,
      );
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not update sync setting.");
    } finally {
      setBusyStoreId(null);
    }
  }

  async function handleSyncNow(channel: ProductChannelStatus) {
    setBusyStoreId(channel.storeId);
    try {
      const result = await syncSingleProduct(workspaceId, productId, [channel.storeId]);
      if (result.failed > 0) toast.warning(`${channel.storeName}: ${result.summary}`);
      else toast.success(`${channel.storeName}: ${result.summary}`);
      await load();
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not sync stock.");
    } finally {
      setBusyStoreId(null);
    }
  }

  async function handlePublish(channel: ProductChannelStatus) {
    setBusyStoreId(channel.storeId);
    try {
      const result = await publishProductToStoreApi(workspaceId, productId, channel.storeId);
      toast.success(`Published to ${result.storeName}!`);
      await load();
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not publish product.");
    } finally {
      setBusyStoreId(null);
    }
  }

  async function handleResolve(
    channel: ProductChannelStatus,
    resolution: "keep_central" | "keep_store",
  ) {
    if (!channel.conflict) return;
    setBusyStoreId(channel.storeId);
    try {
      const res = await resolveStockConflictApi(workspaceId, channel.conflict.linkId, resolution);
      toast.success(res.message);
      await load();
      if (resolution === "keep_store") onStockChanged?.();
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not resolve stock conflict.");
    } finally {
      setBusyStoreId(null);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base font-semibold">
          <Store className="size-4 text-emerald-600" />
          Store Sync Channels
        </CardTitle>
        <CardDescription className="text-xs">
          Turn sync on or off per store, publish this product anywhere in 1 click, or resolve stock differences.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-3">
        <div className="flex items-center justify-between rounded-lg border bg-background p-2.5">
          <div className="flex items-center gap-2.5">
            <div className="flex size-7 items-center justify-center rounded-md bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="size-4" />
            </div>
            <div>
              <p className="font-medium text-xs">PakCommerce Central</p>
              <p className="text-[11px] text-muted-foreground">Master stock &amp; price</p>
            </div>
          </div>
          <Badge variant="secondary" className="bg-emerald-500/10 text-[10px] text-emerald-700 dark:text-emerald-300">
            Source
          </Badge>
        </div>

        {loading ? (
          <div className="h-16 animate-pulse rounded-lg bg-muted" />
        ) : channels.length === 0 ? (
          <div className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
            No stores connected yet.{" "}
            <Link href="/dashboard/store-sync" className="font-medium text-foreground underline">
              Connect Shopify or WooCommerce
            </Link>
          </div>
        ) : (
          channels.map((channel) => {
            const busy = busyStoreId === channel.storeId;
            return (
              <div key={channel.storeId} className="space-y-2 rounded-lg border bg-background p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-card">
                      <StoreLogo provider={channel.provider} />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate font-medium text-xs">{channel.storeName}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {channel.linked
                          ? channel.lastSyncedAt
                            ? `Synced ${formatDistanceToNow(new Date(channel.lastSyncedAt), { addSuffix: true })}`
                            : "Linked"
                          : "Not published here yet"}
                      </p>
                    </div>
                  </div>

                  {channel.linked ? (
                    <Switch
                      checked={channel.syncEnabled}
                      disabled={busy}
                      onCheckedChange={(checked) => void handleToggle(channel, checked)}
                      aria-label={`Sync to ${channel.storeName}`}
                    />
                  ) : null}
                </div>

                {channel.conflict ? (
                  <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs">
                    <div className="flex items-center gap-1.5 font-medium text-amber-800 dark:text-amber-200">
                      <AlertTriangle className="size-3.5 shrink-0" />
                      Stock differs ({channel.conflict.variantTitle}): PakCommerce{" "}
                      <strong>{channel.conflict.centralQty ?? 0}</strong> vs. {channel.storeName}{" "}
                      <strong>{channel.conflict.externalQty}</strong>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        disabled={busy}
                        onClick={() => void handleResolve(channel, "keep_central")}
                      >
                        Keep PakCommerce
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-[11px]"
                        disabled={busy}
                        onClick={() => void handleResolve(channel, "keep_store")}
                      >
                        Keep Store Value
                      </Button>
                    </div>
                  </div>
                ) : null}

                <div className="flex items-center justify-end gap-1.5">
                  {channel.linked ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1 text-xs"
                      disabled={busy}
                      onClick={() => void handleSyncNow(channel)}
                    >
                      <RefreshCw className={cn("size-3", busy && "animate-spin")} />
                      {busy ? "Syncing…" : "Sync Now"}
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      className="h-7 gap-1 text-xs"
                      disabled={busy}
                      onClick={() => void handlePublish(channel)}
                    >
                      <Upload className="size-3" />
                      {busy
                        ? "Publishing…"
                        : channel.provider === "shopify"
                          ? "Publish to Shopify"
                          : channel.provider === "woocommerce"
                            ? "Publish to WooCommerce"
                            : "Publish to Demo"}
                    </Button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}
