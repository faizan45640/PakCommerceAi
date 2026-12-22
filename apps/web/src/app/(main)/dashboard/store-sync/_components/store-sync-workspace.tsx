"use client";

import * as React from "react";
import { Link2 } from "lucide-react";
import type { StoreSummary } from "@pakcommerce/shared";
import { toast } from "sonner";

import { LoadingState } from "@/components/dashboard/loading-state";
import { PageHeader } from "@/components/dashboard/page-header";
import { Button } from "@/components/ui/button";
import { StockConflictsCard } from "@/components/store-sync/stock-conflicts-card";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { fetchCurrentWorkspace } from "@/lib/api/products";
import { fetchInboundOffers, fetchStockConflicts, fetchStores } from "@/lib/api/stores";

import { ConnectStoreDialog } from "./connect-store-dialog";
import { HowSyncWorks } from "./how-sync-works";
import { PartnersPanel } from "./partners-panel";
import { RulesPanel } from "./rules-panel";
import { StoresPanel } from "./stores-panel";
import { STORE_SYNC_PATH, isStoreSyncTab, type StoreSyncTab } from "./store-sync-tabs";

/** Shows the result of a Shopify/WooCommerce approval redirect once, then cleans the URL. */
function useConnectRedirectToast() {
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shopifyStatus = params.get("shopify");
    const wooStatus = params.get("woocommerce");
    if (!shopifyStatus && !wooStatus) return;

    if (shopifyStatus === "connected") {
      const shop = params.get("shop");
      toast.success(shop ? `${shop} connected. Importing your products now.` : "Shopify store connected.");
    } else if (shopifyStatus === "error") {
      toast.error(params.get("reason") || "Could not connect your Shopify store.");
    }

    if (wooStatus === "connected") {
      toast.success("WooCommerce store connected. Importing your products now.");
    } else if (wooStatus === "error") {
      toast.error(params.get("reason") || "Could not connect your WooCommerce store.");
    }

    for (const key of ["shopify", "woocommerce", "storeId", "shop", "reason"]) params.delete(key);
    const nextSearch = params.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}`);
  }, []);
}

export function StoreSyncWorkspace({ initialTab }: { initialTab: StoreSyncTab }) {
  const [tab, setTab] = React.useState<StoreSyncTab>(initialTab);
  const [workspaceId, setWorkspaceId] = React.useState<string | null>(null);
  const [stores, setStores] = React.useState<StoreSummary[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [connectOpen, setConnectOpen] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  const [conflictCount, setConflictCount] = React.useState(0);
  const [offerCount, setOfferCount] = React.useState(0);

  useConnectRedirectToast();

  React.useEffect(() => {
    let ignore = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const workspace = await fetchCurrentWorkspace();
        const [nextStores, conflicts, offers] = await Promise.all([
          fetchStores(workspace.id),
          // The tab badge must show even when the page opens on another tab.
          fetchStockConflicts(workspace.id).catch(() => []),
          fetchInboundOffers(workspace.id).catch(() => []),
        ]);
        if (ignore) return;
        setWorkspaceId(workspace.id);
        setStores(nextStores);
        setConflictCount(conflicts.length);
        setOfferCount(offers.length);
      } catch (err) {
        if (!ignore) setError(err instanceof Error ? err.message : "Could not load your stores.");
      } finally {
        if (!ignore) setLoading(false);
      }
    })();
    return () => {
      ignore = true;
    };
  }, [attempt]);

  function changeTab(value: string) {
    if (!isStoreSyncTab(value)) return;
    setTab(value);
    const url = value === "stores" ? STORE_SYNC_PATH : `${STORE_SYNC_PATH}?tab=${value}`;
    window.history.replaceState({}, "", url);
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Store Sync"
        description="PakCommerce keeps your main stock count. Your Shopify and WooCommerce stores follow it automatically."
        actions={
          <Button size="sm" disabled={!workspaceId} onClick={() => setConnectOpen(true)}>
            <Link2 className="size-4" />
            Connect a store
          </Button>
        }
      />

      {loading && !workspaceId ? (
        <LoadingState rows={4} />
      ) : error || !workspaceId ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <p role="alert" className="text-destructive text-sm">
              {error ?? "Could not load your stores."}
            </p>
            <Button size="sm" variant="outline" onClick={() => setAttempt((value) => value + 1)}>
              Try again
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <HowSyncWorks defaultOpen={stores.length === 0} />

          <Tabs value={tab} onValueChange={changeTab} className="flex flex-col gap-4">
            <TabsList className="w-fit gap-1">
              <TabsTrigger value="stores" className="gap-1.5">
                Stores
                {conflictCount + offerCount > 0 ? (
                  <span
                    className="rounded-full bg-amber-500/20 px-1.5 text-[10px] text-amber-800 tabular-nums dark:text-amber-200"
                    aria-label={`${conflictCount + offerCount} items need your attention`}
                  >
                    {conflictCount + offerCount}
                  </span>
                ) : null}
              </TabsTrigger>
              <TabsTrigger value="rules">Rules</TabsTrigger>
              <TabsTrigger value="partners">Partners</TabsTrigger>
            </TabsList>

            <TabsContent value="stores" className="flex flex-col gap-4">
              <StockConflictsCard workspaceId={workspaceId} hideWhenEmpty onCountChange={setConflictCount} />
              <StoresPanel
                workspaceId={workspaceId}
                stores={stores}
                onStoresChange={setStores}
                onConnectClick={() => setConnectOpen(true)}
              />
            </TabsContent>

            <TabsContent value="rules" className="flex flex-col gap-4">
              <RulesPanel workspaceId={workspaceId} stores={stores} />
            </TabsContent>

            <TabsContent value="partners" className="flex flex-col gap-4">
              <PartnersPanel workspaceId={workspaceId} stores={stores} />
            </TabsContent>
          </Tabs>

          <ConnectStoreDialog
            workspaceId={workspaceId}
            open={connectOpen}
            onOpenChange={setConnectOpen}
            onConnected={(store) => setStores((prev) => [store, ...prev])}
          />
        </>
      )}
    </div>
  );
}
