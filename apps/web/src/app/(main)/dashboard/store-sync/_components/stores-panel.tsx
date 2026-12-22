"use client";

import * as React from "react";
import { formatDistanceToNow } from "date-fns";
import { ArrowDownToLine, ArrowRight, CheckCircle2, History, Plug, Store, Trash2, XCircle } from "lucide-react";
import type { StoreSummary, SyncLog } from "@pakcommerce/shared";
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
import { ApiRequestError } from "@/lib/api/api-client";
import {
  disconnectStore,
  fetchSyncLogs,
  repairStoreWebhooksApi,
  syncStoreProducts,
  testStoreConnection,
} from "@/lib/api/stores";
import {
  type ImportTone,
  importResultSentence,
  importStatusLabel,
  importToast,
  storeConnectionLabel,
} from "@/lib/store-sync/sync-log-copy";
import { cn } from "@/lib/utils";

import { PROVIDER_LABELS, ProviderIcon } from "@/components/store-sync/store-provider";

import { InboundOffersCard } from "./inbound-offers-card";

const TONE_CLASS: Record<ImportTone, string> = {
  good: "border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  warning: "border-amber-600/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  bad: "border-destructive/40 bg-destructive/10 text-destructive",
  busy: "bg-muted text-muted-foreground",
};

function StoreStatusBadge({ status }: { status: StoreSummary["status"] }) {
  const { label, tone } = storeConnectionLabel(status);
  return (
    <Badge variant="secondary" className={cn("gap-1 text-[10px]", TONE_CLASS[tone])}>
      {tone === "good" ? <CheckCircle2 className="size-3" /> : <XCircle className="size-3" />}
      {label}
    </Badge>
  );
}

type PendingAction = { kind: "import" | "disconnect"; store: StoreSummary };

interface StoresPanelProps {
  workspaceId: string;
  stores: StoreSummary[];
  onStoresChange: (update: (stores: StoreSummary[]) => StoreSummary[]) => void;
  onConnectClick: () => void;
}

export function StoresPanel({ workspaceId, stores, onStoresChange, onConnectClick }: StoresPanelProps) {
  const [logs, setLogs] = React.useState<SyncLog[]>([]);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<PendingAction | null>(null);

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

  const storeName = (storeId: string, fallback: SyncLog["provider"]) =>
    stores.find((s) => s.id === storeId)?.name ?? PROVIDER_LABELS[fallback];

  async function runImport(store: StoreSummary) {
    setBusyId(store.id);
    try {
      const result = await syncStoreProducts(workspaceId, store.id);
      onStoresChange((prev) => prev.map((s) => (s.id === store.id ? result.store : s)));
      setLogs((prev) => [result.log, ...prev].slice(0, 30));
      const message = importToast(store.name, result.log);
      if (result.log.status === "failed") toast.error(message);
      else if (result.log.status === "partial") toast.warning(message);
      else toast.success(message);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : `Couldn't bring products in from ${store.name}.`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleCheck(store: StoreSummary) {
    if (busyId) return;
    setBusyId(store.id);
    try {
      const updated = await testStoreConnection(workspaceId, store.id);
      onStoresChange((prev) => prev.map((s) => (s.id === store.id ? updated : s)));
      if (updated.status === "connected") toast.success(`${store.name} is connected and answering.`);
      else toast.error(updated.lastSyncError ?? `PakCommerce can't reach ${store.name}. Try connecting it again.`);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Couldn't check the connection.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleRepairWebhooks(store: StoreSummary) {
    if (busyId) return;
    setBusyId(store.id);
    try {
      const result = await repairStoreWebhooksApi(workspaceId, store.id);
      if (result.failed.length > 0) {
        toast.warning(
          `${store.name}: registered ${result.registered.length} webhook(s); ${result.failed.length} failed (${result.failed[0]!.topic}: ${result.failed[0]!.reason}).`,
        );
      } else {
        toast.success(`${store.name}: all ${result.registered.length} webhooks are registered.`);
      }
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Couldn't repair webhooks.");
    } finally {
      setBusyId(null);
    }
  }

  async function runDisconnect(store: StoreSummary) {
    setBusyId(store.id);
    try {
      await disconnectStore(workspaceId, store.id);
      onStoresChange((prev) => prev.filter((s) => s.id !== store.id));
      setLogs((prev) => prev.filter((log) => log.storeId !== store.id));
      toast.success(`${store.name} is disconnected. Your products are still in PakCommerce.`);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Couldn't disconnect the store.");
    } finally {
      setBusyId(null);
    }
  }

  async function confirmPending() {
    if (!pending) return;
    const { kind, store } = pending;
    setPending(null);
    if (kind === "import") await runImport(store);
    else await runDisconnect(store);
  }

  return (
    <div className="flex flex-col gap-4">
      <InboundOffersCard
        workspaceId={workspaceId}
        onAccepted={() => {
          // Refresh import history + store product counts after Allow.
          fetchSyncLogs(workspaceId)
            .then(setLogs)
            .catch(() => {});
        }}
      />
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Plug className="size-4 text-muted-foreground" />
            Your stores
          </CardTitle>
          <CardDescription className="text-xs">
            Stock goes out to these stores by itself. New products from a store show up above for you to Allow.
            Use &quot;Import products&quot; for a full catalog pull.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {stores.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed py-8 text-center">
              <Store className="size-6 text-muted-foreground/60" />
              <p className="font-medium text-sm">No stores connected yet</p>
              <p className="max-w-sm text-muted-foreground text-xs">
                Connect your Shopify or WooCommerce store, or try the Demo Store to see how it works first.
              </p>
              <Button size="sm" variant="outline" className="mt-1 h-7 text-xs" onClick={onConnectClick}>
                Connect your first store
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
                          <span aria-hidden>•</span>
                          <span>
                            {store.productCount} {store.productCount === 1 ? "product" : "products"} linked
                          </span>
                          <span aria-hidden>•</span>
                          <span>
                            {store.lastSyncedAt
                              ? `Last import ${formatDistanceToNow(new Date(store.lastSyncedAt), { addSuffix: true })}`
                              : "Never imported"}
                          </span>
                        </div>
                        {store.lastSyncError ? (
                          <p className="mt-0.5 truncate text-[11px] text-destructive" title={store.lastSyncError}>
                            {store.lastSyncError}
                          </p>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 text-xs"
                        disabled={busy}
                        onClick={() => void handleCheck(store)}
                      >
                        Check connection
                      </Button>
                      {store.provider !== "mock" ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 text-xs"
                          disabled={busy || store.status !== "connected"}
                          title="Re-register webhook topics (create, update, delete, orders)"
                          onClick={() => void handleRepairWebhooks(store)}
                        >
                          Repair webhooks
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 text-xs"
                        disabled={busy || store.status !== "connected"}
                        title={store.status !== "connected" ? "Reconnect the store first" : undefined}
                        onClick={() => setPending({ kind: "import", store })}
                      >
                        <ArrowDownToLine className={cn("size-3", busy && "animate-bounce")} />
                        {busy ? "Importing…" : "Import products"}
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-7 text-muted-foreground hover:text-destructive"
                        aria-label={`Disconnect ${store.name}`}
                        title="Disconnect"
                        disabled={busy}
                        onClick={() => setPending({ kind: "disconnect", store })}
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
              Recent imports
            </CardTitle>
            <CardDescription className="text-xs">
              Each time products were brought in from a store. Stock sent out to stores isn&apos;t listed here.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border text-xs">
              {logs.slice(0, 8).map((log) => {
                const { label, tone } = importStatusLabel(log.status);
                return (
                  <li key={log.id} className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                    <div className="flex min-w-0 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{storeName(log.storeId, log.provider)}</span>
                        <Badge variant="secondary" className={cn("text-[10px]", TONE_CLASS[tone])}>
                          {label}
                        </Badge>
                      </div>
                      <p className="text-muted-foreground">{importResultSentence(log)}</p>
                    </div>
                    <span className="shrink-0 text-muted-foreground">
                      {formatDistanceToNow(new Date(log.startedAt), { addSuffix: true })}
                    </span>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      <Dialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          {pending?.kind === "import" ? (
            <>
              <DialogHeader>
                <DialogTitle>Import products from {pending.store.name}?</DialogTitle>
                <DialogDescription asChild>
                  <div className="flex items-center gap-2 pt-1 font-medium text-foreground text-xs">
                    {pending.store.name}
                    <ArrowRight className="size-3.5 text-muted-foreground" />
                    PakCommerce
                  </div>
                </DialogDescription>
              </DialogHeader>
              <ul className="list-disc space-y-1 pl-4 text-muted-foreground text-xs">
                <li>Products that aren&apos;t in PakCommerce yet are added.</li>
                <li>
                  Products you already have take the store&apos;s names, prices and photos. Changes you made to those
                  in PakCommerce are replaced.
                </li>
                <li>
                  If the store&apos;s stock is different and you also changed it here, nothing is overwritten. You&apos;ll
                  be asked which number to keep.
                </li>
              </ul>
              <DialogFooter>
                <Button variant="outline" size="sm" onClick={() => setPending(null)}>
                  Cancel
                </Button>
                <Button size="sm" className="gap-1" onClick={() => void confirmPending()}>
                  <ArrowDownToLine className="size-3.5" />
                  Import products
                </Button>
              </DialogFooter>
            </>
          ) : pending?.kind === "disconnect" ? (
            <>
              <DialogHeader>
                <DialogTitle>Disconnect {pending.store.name}?</DialogTitle>
                <DialogDescription className="text-xs">
                  PakCommerce stops sending stock to this store. Nothing is deleted on the store itself.
                </DialogDescription>
              </DialogHeader>
              <ul className="list-disc space-y-1 pl-4 text-muted-foreground text-xs">
                <li>Your products stay in PakCommerce.</li>
                <li>The links to this store&apos;s products, its import history and its auto-list rules are removed.</li>
                <li>To use it again, connect it again and import its products.</li>
              </ul>
              <DialogFooter>
                <Button variant="outline" size="sm" onClick={() => setPending(null)}>
                  Keep connected
                </Button>
                <Button variant="destructive" size="sm" onClick={() => void confirmPending()}>
                  Disconnect
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
