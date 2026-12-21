"use client";

import * as React from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { AlertTriangle, ArrowUpFromLine, Store, Upload } from "lucide-react";
import { toast } from "sonner";

import { LoadError, loadErrorMessage } from "@/components/store-sync/load-error";
import { StockConflictsCard } from "@/components/store-sync/stock-conflicts-card";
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
import { Switch } from "@/components/ui/switch";
import { ApiRequestError } from "@/lib/api/api-client";
import {
  fetchProductChannels,
  publishProductToStoreApi,
  syncSingleProduct,
  toggleProductChannelSync,
  type ProductChannelStatus,
} from "@/lib/api/stores";
import { stockSentMessage } from "@/lib/store-sync/sync-log-copy";
import { cn } from "@/lib/utils";

import { PROVIDER_LABELS, ProviderIcon } from "@/components/store-sync/store-provider";

interface ChannelSyncCardProps {
  workspaceId: string;
  productId: string;
  onStockChanged?: () => void;
}

/** Where this product is listed, whether its stock follows PakCommerce there, and any conflict to settle. */
export function ChannelSyncCard({ workspaceId, productId, onStockChanged }: ChannelSyncCardProps) {
  const [channels, setChannels] = React.useState<ProductChannelStatus[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [busyStoreId, setBusyStoreId] = React.useState<string | null>(null);
  const [publishTarget, setPublishTarget] = React.useState<ProductChannelStatus | null>(null);

  const load = React.useCallback(async () => {
    try {
      setChannels(await fetchProductChannels(workspaceId, productId));
      setLoadError(null);
    } catch (err) {
      setLoadError(loadErrorMessage(err, "Couldn't load this product's stores."));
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
      setChannels((prev) => prev.map((c) => (c.storeId === channel.storeId ? { ...c, syncEnabled: enabled } : c)));
      toast.success(
        enabled
          ? `Auto stock updates on: ${channel.storeName} will get this product's stock changes.`
          : `Auto stock updates paused: ${channel.storeName} keeps its current stock for this product.`,
      );
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not change the setting.");
    } finally {
      setBusyStoreId(null);
    }
  }

  async function handleSendStock(channel: ProductChannelStatus) {
    setBusyStoreId(channel.storeId);
    try {
      const result = await syncSingleProduct(workspaceId, productId, [channel.storeId]);
      if (
        result.updated === 0 &&
        result.failed === 0 &&
        result.skipReasons &&
        result.skipReasons.notListed > 0
      ) {
        setPublishTarget(channel);
        return;
      }
      const { text, tone } = stockSentMessage(result, channel.storeName);
      toast[tone](text);
      await load();
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : `Couldn't send stock to ${channel.storeName}.`);
    } finally {
      setBusyStoreId(null);
    }
  }

  async function confirmPublish() {
    const channel = publishTarget;
    if (!channel) return;
    setBusyStoreId(channel.storeId);
    try {
      const result = await publishProductToStoreApi(workspaceId, productId, channel.storeId);
      toast.success(`Listed on ${result.storeName}. Its stock will now update by itself.`);
      setPublishTarget(null);
      await load();
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not list the product.");
    } finally {
      setBusyStoreId(null);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 font-semibold text-base">
          <Store className="size-4 text-emerald-600" />
          Stores
        </CardTitle>
        <CardDescription className="text-xs leading-relaxed">
          PakCommerce holds this product&apos;s main stock. Stores where it&apos;s listed get every change by themselves.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-3">
        <StockConflictsCard
          workspaceId={workspaceId}
          productId={productId}
          hideWhenEmpty
          className="shadow-none"
          onResolved={(resolution) => {
            void load();
            if (resolution === "keep_store") onStockChanged?.();
          }}
        />

        {loading ? (
          <div className="h-16 animate-pulse rounded-lg bg-muted" />
        ) : loadError && channels.length === 0 ? (
          <LoadError message={loadError} onRetry={() => void load()} />
        ) : channels.length === 0 ? (
          <div className="rounded-lg border border-dashed p-4 text-center text-muted-foreground text-xs">
            No stores connected yet.{" "}
            <Link href="/dashboard/store-sync" className="font-medium text-foreground underline">
              Connect Shopify or WooCommerce
            </Link>
          </div>
        ) : (
          channels.map((channel) => {
            const busy = busyStoreId === channel.storeId;
            const hasConflict = channel.conflict !== null;
            return (
              <div key={channel.storeId} className="space-y-2.5 rounded-lg border bg-background p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-card">
                      <ProviderIcon provider={channel.provider} />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate font-medium text-xs">{channel.storeName}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {!channel.linked
                          ? "Not listed here"
                          : channel.lastSyncedAt
                            ? `Listed · stock sent ${formatDistanceToNow(new Date(channel.lastSyncedAt), { addSuffix: true })}`
                            : "Listed"}
                      </p>
                    </div>
                  </div>
                  {hasConflict ? (
                    <Badge
                      variant="secondary"
                      className="shrink-0 gap-1 bg-amber-500/15 text-[10px] text-amber-800 dark:text-amber-200"
                    >
                      <AlertTriangle className="size-3" />
                      Needs your decision
                    </Badge>
                  ) : null}
                </div>

                {channel.linked ? (
                  <>
                    <label className="flex items-start justify-between gap-3 rounded-md bg-muted/40 p-2">
                      <span className="space-y-0.5">
                        <span className="block font-medium text-xs">Auto stock updates</span>
                        <span className="block text-[11px] text-muted-foreground">
                          {channel.syncEnabled
                            ? `On: stock changes here go to ${channel.storeName}.`
                            : `Paused: ${channel.storeName} keeps its current stock for this product.`}
                        </span>
                      </span>
                      <Switch
                        checked={channel.syncEnabled}
                        disabled={busy}
                        onCheckedChange={(checked) => void handleToggle(channel, checked)}
                        aria-label={`Auto stock updates to ${channel.storeName}`}
                      />
                    </label>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {hasConflict ? (
                        <span className="text-[11px] text-muted-foreground">Settle the conflict above first.</span>
                      ) : !channel.syncEnabled ? (
                        <span className="text-[11px] text-muted-foreground">Turn on auto stock updates to send stock.</span>
                      ) : null}
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 text-xs"
                        disabled={busy || hasConflict || !channel.syncEnabled}
                        title={`Sends PakCommerce's current stock to ${channel.storeName}`}
                        onClick={() => void handleSendStock(channel)}
                      >
                        <ArrowUpFromLine className={cn("size-3", busy && "animate-pulse")} />
                        {busy ? "Sending…" : "Send stock now"}
                      </Button>
                    </div>
                  </>
                ) : (
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      className={cn(
                        "h-8 gap-1.5 text-xs font-medium text-white shadow-2xs",
                        channel.provider === "shopify"
                          ? "bg-emerald-600 hover:bg-emerald-700"
                          : channel.provider === "woocommerce"
                            ? "bg-violet-600 hover:bg-violet-700"
                            : "bg-sky-600 hover:bg-sky-700",
                      )}
                      disabled={busy}
                      onClick={() => setPublishTarget(channel)}
                    >
                      <ProviderIcon provider={channel.provider} className="size-3.5 text-white" />
                      List on {PROVIDER_LABELS[channel.provider]}
                    </Button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </CardContent>

      <Dialog
        open={publishTarget !== null}
        onOpenChange={(open) => {
          if (!open && !busyStoreId) setPublishTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          {publishTarget ? (
            <>
              <DialogHeader>
                <DialogTitle>List this product on {publishTarget.storeName}?</DialogTitle>
                <DialogDescription className="text-xs">This creates a new product in your store.</DialogDescription>
              </DialogHeader>
              <ul className="list-disc space-y-1 pl-4 text-sm">
                <li>Its title, description, options, prices, stock and main photo are copied to {publishTarget.storeName}.</li>
                <li>Its status (live or draft) stays the same as in PakCommerce.</li>
                <li>From then on, stock changes here are sent there automatically.</li>
              </ul>
              <DialogFooter>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busyStoreId !== null}
                  onClick={() => setPublishTarget(null)}
                >
                  Cancel
                </Button>
                <Button size="sm" disabled={busyStoreId !== null} onClick={() => void confirmPublish()}>
                  {busyStoreId ? "Listing…" : `Yes, list on ${publishTarget.storeName}`}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
