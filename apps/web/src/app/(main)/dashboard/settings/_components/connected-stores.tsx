"use client";

import * as React from "react";
import { formatDistanceToNow } from "date-fns";
import { CheckCircle2, History, Link2, Plug, RefreshCw, Store, Trash2, XCircle } from "lucide-react";
import { siShopify, siWoo } from "simple-icons";
import type { StoreProvider, StoreSummary, SyncLog } from "@pakcommerce/shared";
import { toast } from "sonner";

import { SimpleIcon } from "@/components/simple-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiRequestError } from "@/lib/api/api-client";
import { fetchCurrentWorkspace } from "@/lib/api/products";
import {
  connectStore,
  disconnectStore,
  fetchStores,
  fetchSyncLogs,
  startShopifyOAuth,
  startWooCommerceOAuth,
  syncStoreProducts,
  testStoreConnection,
} from "@/lib/api/stores";
import { cn } from "@/lib/utils";

import { PartnerAndRulesCards } from "./partner-and-rules";
import { SyncGroupsCard } from "./sync-groups";

const PROVIDER_META: Record<StoreProvider, { label: string; color: string }> = {
  shopify: { label: "Shopify", color: "text-emerald-600" },
  woocommerce: { label: "WooCommerce", color: "text-violet-600" },
  mock: { label: "Demo Store", color: "text-sky-600" },
};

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

function ProviderIcon({ provider }: { provider: StoreProvider }) {
  if (provider === "shopify") return <SimpleIcon icon={siShopify} className="size-4" />;
  if (provider === "woocommerce") return <SimpleIcon icon={siWoo} className="size-4" />;
  return <Store className="size-4 text-sky-600" />;
}

function StoreStatusBadge({ status }: { status: StoreSummary["status"] }) {
  if (status === "connected") {
    return (
      <Badge variant="secondary" className="gap-1 border-emerald-600/40 bg-emerald-500/10 text-[10px] text-emerald-700 dark:text-emerald-300">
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

export function ConnectedStores() {
  const [workspaceId, setWorkspaceId] = React.useState<string | null>(null);
  const [stores, setStores] = React.useState<StoreSummary[]>([]);
  const [logs, setLogs] = React.useState<SyncLog[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);

  const [provider, setProvider] = React.useState<StoreProvider>("shopify");
  const [storeName, setStoreName] = React.useState("");
  const [storeUrl, setStoreUrl] = React.useState("");
  const [accessToken, setAccessToken] = React.useState("");
  const [shopifyManual, setShopifyManual] = React.useState(false);
  const [wooManual, setWooManual] = React.useState(false);
  const [consumerKey, setConsumerKey] = React.useState("");
  const [consumerSecret, setConsumerSecret] = React.useState("");
  const [connecting, setConnecting] = React.useState(false);

  const load = React.useCallback(async (wsId: string) => {
    const [nextStores, nextLogs] = await Promise.all([fetchStores(wsId), fetchSyncLogs(wsId)]);
    setStores(nextStores);
    setLogs(nextLogs);
  }, []);

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shopifyStatus = params.get("shopify");
    const wooStatus = params.get("woocommerce");
    if (!shopifyStatus && !wooStatus) return;

    if (shopifyStatus === "connected") {
      const shop = params.get("shop");
      toast.success(shop ? `Shopify store ${shop} connected & initial import started!` : "Shopify store connected!");
    } else if (shopifyStatus === "error") {
      toast.error(params.get("reason") || "Could not complete Shopify connection.");
    }

    if (wooStatus === "connected") {
      toast.success("WooCommerce store authorized & initial import started!");
    } else if (wooStatus === "error") {
      toast.error(params.get("reason") || "Could not complete WooCommerce connection.");
    }

    params.delete("shopify");
    params.delete("woocommerce");
    params.delete("storeId");
    params.delete("shop");
    params.delete("reason");
    const nextSearch = params.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}`);
  }, []);

  React.useEffect(() => {
    let ignore = false;
    (async () => {
      try {
        const ws = await fetchCurrentWorkspace();
        if (ignore) return;
        setWorkspaceId(ws.id);
        await load(ws.id);
      } catch (err) {
        if (!ignore) setError(err instanceof Error ? err.message : "Could not load connected stores.");
      } finally {
        if (!ignore) setLoading(false);
      }
    })();
    return () => {
      ignore = true;
    };
  }, [load]);

  function resetForm() {
    setStoreName("");
    setStoreUrl("");
    setAccessToken("");
    setConsumerKey("");
    setConsumerSecret("");
  }

  async function handleConnect(event: React.FormEvent) {
    event.preventDefault();
    if (!workspaceId || connecting) return;
    setConnecting(true);
    try {
      if (provider === "shopify" && !shopifyManual) {
        const { installUrl } = await startShopifyOAuth(workspaceId, storeUrl.trim());
        window.location.assign(installUrl);
        return;
      }

      if (provider === "woocommerce" && !wooManual) {
        const { installUrl } = await startWooCommerceOAuth(workspaceId, storeUrl.trim());
        window.location.assign(installUrl);
        return;
      }

      const created =
        provider === "shopify"
          ? await connectStore({
              workspaceId,
              provider: "shopify",
              name: storeName.trim() || undefined,
              storeUrl: storeUrl.trim(),
              credentials: { accessToken: accessToken.trim(), apiVersion: "2026-01", grantType: "static" },
            })
          : provider === "woocommerce"
            ? await connectStore({
                workspaceId,
                provider: "woocommerce",
                name: storeName.trim() || undefined,
                storeUrl: storeUrl.trim(),
                credentials: { consumerKey: consumerKey.trim(), consumerSecret: consumerSecret.trim() },
              })
            : await connectStore({
                workspaceId,
                provider: "mock",
                name: storeName.trim() || "PakCommerce Demo Store",
                storeUrl: "https://demo.pakcommerce.local",
                credentials: { fixture: "pakistani_apparel" },
              });

      setStores((prev) => [created, ...prev]);
      setDialogOpen(false);
      resetForm();
      toast.success(`${created.name} connected`);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not connect store.");
    } finally {
      setConnecting(false);
    }
  }

  async function handleSync(store: StoreSummary) {
    if (!workspaceId || busyId) return;
    setBusyId(store.id);
    try {
      const result = await syncStoreProducts(workspaceId, store.id);
      setStores((prev) => prev.map((s) => (s.id === store.id ? result.store : s)));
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
    if (!workspaceId || busyId) return;
    setBusyId(store.id);
    try {
      const updated = await testStoreConnection(workspaceId, store.id);
      setStores((prev) => prev.map((s) => (s.id === store.id ? updated : s)));
      if (updated.status === "connected") toast.success(`${store.name} connection OK`);
      else toast.error(updated.lastSyncError ?? "Connection failed");
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Connection check failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDisconnect(store: StoreSummary) {
    if (!workspaceId || busyId) return;
    setBusyId(store.id);
    try {
      await disconnectStore(workspaceId, store.id);
      setStores((prev) => prev.filter((s) => s.id !== store.id));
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
            <Button size="sm" className="h-7 gap-1 text-xs" onClick={() => setDialogOpen(true)}>
              <Link2 className="size-3" />
              Connect Store
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          {error ? (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          ) : loading ? (
            <div className="space-y-2" aria-busy="true">
              <div className="h-14 animate-pulse rounded-lg bg-muted" />
              <div className="h-14 animate-pulse rounded-lg bg-muted/60" />
            </div>
          ) : stores.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed py-8 text-center">
              <Store className="size-6 text-muted-foreground/60" />
              <p className="font-medium text-sm">No stores connected yet</p>
              <p className="max-w-sm text-muted-foreground text-xs">
                Connect your Shopify or WooCommerce store, or try the Demo Store to test syncing right away.
              </p>
              <Button size="sm" variant="outline" className="mt-1 h-7 text-xs" onClick={() => setDialogOpen(true)}>
                Connect first store
              </Button>
            </div>
          ) : (
            <div className="flex flex-col divide-y divide-border">
              {stores.map((store) => {
                const busy = busyId === store.id;
                return (
                  <div key={store.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-background">
                        <ProviderIcon provider={store.provider} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-medium text-sm">{store.name}</span>
                          <StoreStatusBadge status={store.status} />
                          {store.credentialHint ? (
                            <span className="font-mono text-[10px] text-muted-foreground">{store.credentialHint}</span>
                          ) : null}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground text-xs">
                          <span>{PROVIDER_META[store.provider].label}</span>
                          <span>•</span>
                          <span>
                            {store.productCount} {store.productCount === 1 ? "product" : "products"}
                            {store.variantCount > 0 && store.variantCount !== store.productCount
                              ? ` · ${store.variantCount} options`
                              : ""}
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
                      <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy} onClick={() => void handleTest(store)}>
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

      {workspaceId && !loading ? <SyncGroupsCard workspaceId={workspaceId} stores={stores} /> : null}
      {workspaceId && !loading ? <PartnerAndRulesCards workspaceId={workspaceId} stores={stores} /> : null}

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
                    <span className="font-medium">{PROVIDER_META[log.provider].label}</span>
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

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Connect a store</DialogTitle>
            <DialogDescription className="text-xs">
              Credentials are verified live, encrypted at rest with AES-256-GCM, and never sent back to the browser.
            </DialogDescription>
          </DialogHeader>

          <form className="space-y-4" onSubmit={handleConnect}>
            <div className="grid grid-cols-3 gap-2">
              {(["shopify", "woocommerce", "mock"] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setProvider(item)}
                  className={cn(
                    "flex flex-col items-center gap-1.5 rounded-lg border p-2.5 text-xs transition-colors",
                    provider === item
                      ? "border-emerald-600 bg-emerald-500/10 font-medium"
                      : "hover:bg-muted/60",
                  )}
                >
                  <ProviderIcon provider={item} />
                  {PROVIDER_META[item].label}
                </button>
              ))}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="store-name" className="text-xs">Display name (optional)</Label>
              <Input
                id="store-name"
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                placeholder={provider === "mock" ? "PakCommerce Demo Store" : "My Shop"}
              />
            </div>

            {provider !== "mock" ? (
              <div className="space-y-1.5">
                <Label htmlFor="store-url" className="text-xs">Store URL (HTTPS)</Label>
                <Input
                  id="store-url"
                  required
                  value={storeUrl}
                  onChange={(e) => setStoreUrl(e.target.value)}
                  placeholder={provider === "shopify" ? "my-shop.myshopify.com" : "https://shop.example.pk"}
                />
              </div>
            ) : (
              <p className="rounded-lg border bg-muted/30 p-3 text-muted-foreground text-xs">
                Imports 3 sample Pakistani ecommerce products (Lawn 3-Piece, Black Kurta, Peshawari Chappal) with zero external credentials needed.
              </p>
            )}

            {provider === "shopify" ? (
              <div className="space-y-2.5">
                {!shopifyManual ? (
                  <p className="rounded-lg border border-emerald-600/20 bg-emerald-500/5 p-3 text-muted-foreground text-xs">
                    We&apos;ll redirect you to Shopify to approve read/inventory access securely (PKR stores only). No token copying required.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    <Label htmlFor="shopify-token" className="text-xs">Admin API Access Token</Label>
                    <Input
                      id="shopify-token"
                      type="password"
                      required
                      value={accessToken}
                      onChange={(e) => setAccessToken(e.target.value)}
                      placeholder="shpat_…"
                    />
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setShopifyManual((prev) => !prev)}
                  className="text-muted-foreground text-xs underline-offset-4 hover:text-foreground hover:underline"
                >
                  {shopifyManual ? "Use 1-click Shopify OAuth instead" : "Use manual Admin API token instead"}
                </button>
              </div>
            ) : null}

            {provider === "woocommerce" ? (
              <div className="space-y-2.5">
                {!wooManual ? (
                  <p className="rounded-lg border border-violet-600/20 bg-violet-500/5 p-3 text-muted-foreground text-xs">
                    We&apos;ll redirect you to your WordPress/WooCommerce store to click <strong>Approve</strong> once (PKR stores only). No manual Consumer Key/Secret needed.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="wc-key" className="text-xs">Consumer Key</Label>
                      <Input
                        id="wc-key"
                        type="password"
                        required
                        value={consumerKey}
                        onChange={(e) => setConsumerKey(e.target.value)}
                        placeholder="ck_…"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="wc-secret" className="text-xs">Consumer Secret</Label>
                      <Input
                        id="wc-secret"
                        type="password"
                        required
                        value={consumerSecret}
                        onChange={(e) => setConsumerSecret(e.target.value)}
                        placeholder="cs_…"
                      />
                    </div>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setWooManual((prev) => !prev)}
                  className="text-muted-foreground text-xs underline-offset-4 hover:text-foreground hover:underline"
                >
                  {wooManual ? "Use 1-click WooCommerce approval instead" : "Use manual Consumer Key/Secret instead"}
                </button>
              </div>
            ) : null}

            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={connecting}>
                {connecting
                  ? (provider === "shopify" && !shopifyManual) || (provider === "woocommerce" && !wooManual)
                    ? "Redirecting…"
                    : "Verifying…"
                  : provider === "shopify" && !shopifyManual
                    ? "Connect with Shopify"
                    : provider === "woocommerce" && !wooManual
                      ? "Connect with WooCommerce"
                      : "Verify & Connect"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
