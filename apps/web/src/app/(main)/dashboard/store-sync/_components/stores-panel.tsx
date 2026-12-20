"use client";

import * as React from "react";
import { formatDistanceToNow } from "date-fns";
import { CheckCircle2, History, Link2, Plug, RefreshCw, Store, Trash2, XCircle } from "lucide-react";
import type { StoreSummary, SyncLog } from "@pakcommerce/shared";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ApiRequestError } from "@/lib/api/api-client";
import { disconnectStore, fetchSyncLogs, syncStoreProducts, testStoreConnection } from "@/lib/api/stores";
import { cn } from "@/lib/utils";

import { PROVIDER_LABELS, ProviderIcon } from "@/components/store-sync/store-provider";

function formatSyncSummary(log: SyncLog): string {
  if (log.status === "failed") return log.errorSummary || "Could not reach store.";
  if (log.fetchedCount === 0) return "No products found in store yet";
  const parts: string[] = [];
  if (log.createdCount > 0) parts.push(`${log.createdCount} new`);
  if (log.updatedCount > 0) parts.push(`${log.updatedCount} updated (prices, stock & photos)`);
  if (log.skippedCount > 0) parts.push(`${log.skippedCount} skipped`);
  return parts.length > 0 ? parts.join(" · ") : "Everything is up to date";
}

function formatSyncStatusLabel(status: SyncLog["status"]): string {
  if (status === "succeeded") return "Done";
  if (status === "partial") return "Partial";
  if (status === "failed") return "Issue";
  return "Syncing";
}

function StoreStatusBadge({ status }: { status: StoreSummary["status"] }) {
  if (status === "connected") {
    return (
      <Badge
        variant="secondary"
        className="gap-1 border-emerald-600/40 bg-emerald-500/10 text-[10px] text-emerald-700 dark:text-emerald-300"
      >
        <CheckCircle2 className="size-3" />
        Connected
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className="gap-1 border-destructive/40 bg-destructive/10 text-[10px] text-destructive">
      <XCircle className="size-3" />
      {status === "error" ? "Error" : "Disconnected"}
    </Badge>
  );
}

interface StoresPanelProps {
  workspaceId: string;
  stores: StoreSummary[];
  onStoresChange: (update: (stores: StoreSummary[]) => StoreSummary[]) => void;
  onConnectClick: () => void;
}

export function StoresPanel({ workspaceId, stores, onStoresChange, onConnectClick }: StoresPanelProps) {
  const [logs, setLogs] = React.useState<SyncLog[]>([]);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  React.useEffect(() => {
    let ignore = false;
    fetchSyncLogs(workspaceId)
      .then((rows) => {
        if (!ignore) setLogs(rows);
      })
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, [workspaceId]);

  async function handleSync(store: StoreSummary) {
    if (busyId) return;
    setBusyId(store.id);
    try {
      const result = await syncStoreProducts(workspaceId, store.id);
      onStoresChange((prev) => prev.map((s) => (s.id === store.id ? result.store : s)));
      setLogs((prev) => [result.log, ...prev].slice(0, 30));
      toast.success(
        `Synced ${store.name}: ${result.log.createdCount} added, ${result.log.updatedCount} updated, ${result.log.skippedCount} skipped`,
      );
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Sync failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleTest(store: StoreSummary) {
    if (busyId) return;
    setBusyId(store.id);
    try {
      const updated = await testStoreConnection(workspaceId, store.id);
      onStoresChange((prev) => prev.map((s) => (s.id === store.id ? updated : s)));
      if (updated.status === "connected") toast.success(`${store.name} connection OK`);
      else toast.error(updated.lastSyncError ?? "Connection failed");
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Connection check failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDisconnect(store: StoreSummary) {
    if (busyId) return;
    setBusyId(store.id);
    try {
      await disconnectStore(workspaceId, store.id);
      onStoresChange((prev) => prev.filter((s) => s.id !== store.id));
      toast.success(`${store.name} disconnected`);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not disconnect store.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Plug className="size-4 text-muted-foreground" />
            Connected Stores
          </CardTitle>
          <CardDescription className="text-xs">
            Connect Shopify, WooCommerce, or a Demo Store to import products into your central catalog.
          </CardDescription>
          <CardAction>
            <Button size="sm" className="h-7 gap-1 text-xs" onClick={onConnectClick}>
              <Link2 className="size-3" />
              Connect Store
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          {stores.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed py-8 text-center">
              <Store className="size-6 text-muted-foreground/60" />
              <p className="font-medium text-sm">No stores connected yet</p>
              <p className="max-w-sm text-muted-foreground text-xs">
                Connect your Shopify or WooCommerce store, or try the Demo Store to test syncing right away.
              </p>
              <Button size="sm" variant="outline" className="mt-1 h-7 text-xs" onClick={onConnectClick}>
                Connect first store
              </Button>
            </div>
          ) : (
            <div className="flex flex-col divide-y divide-border">
              {stores.map((store) => {
                const busy = busyId === store.id;
                return (
                  <div
                    key={store.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-background">
                        <ProviderIcon provider={store.provider} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-medium text-sm">{store.name}</span>
                          <StoreStatusBadge status={store.status} />
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground text-xs">
                          <span>{PROVIDER_LABELS[store.provider]}</span>
                          <span>•</span>
                          <span>
                            {store.productCount} {store.productCount === 1 ? "product" : "products"}
                          </span>
                          <span>•</span>
                          <span>
                            {store.lastSyncedAt
                              ? `Updated ${formatDistanceToNow(new Date(store.lastSyncedAt), { addSuffix: true })}`
                              : "Not synced yet"}
                          </span>
                        </div>
                        {store.lastSyncError ? (
                          <p className="mt-0.5 truncate text-[11px] text-destructive">{store.lastSyncError}</p>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        disabled={busy}
                        onClick={() => void handleTest(store)}
                      >
                        Test
                      </Button>
                      <Button size="sm" className="h-7 gap-1 text-xs" disabled={busy} onClick={() => void handleSync(store)}>
                        <RefreshCw className={cn("size-3", busy && "animate-spin")} />
                        {busy ? "Syncing…" : "Sync now"}
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-7 text-muted-foreground hover:text-destructive"
                        aria-label={`Disconnect ${store.name}`}
                        disabled={busy}
                        onClick={() => void handleDisconnect(store)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {logs.length > 0 ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <History className="size-4 text-muted-foreground" />
              Recent Sync Logs
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border text-xs">
              {logs.slice(0, 8).map((log) => (
                <li key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                  <div className="flex items-center gap-2">
                    <Badge
                      variant="secondary"
                      className={cn(
                        "text-[10px]",
                        log.status === "succeeded" && "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                        log.status === "partial" && "bg-amber-500/10 text-amber-700 dark:text-amber-300",
                        log.status === "failed" && "bg-destructive/10 text-destructive",
                      )}
                    >
                      {formatSyncStatusLabel(log.status)}
                    </Badge>
                    <span className="font-medium">{PROVIDER_LABELS[log.provider]}</span>
                    <span className="text-muted-foreground">{formatSyncSummary(log)}</span>
                  </div>
                  <span className="text-muted-foreground">
                    {formatDistanceToNow(new Date(log.startedAt), { addSuffix: true })}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
