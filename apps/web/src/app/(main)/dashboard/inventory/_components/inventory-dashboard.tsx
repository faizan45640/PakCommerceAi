"use client";

import * as React from "react";
import Link from "next/link";
import { Plus, RefreshCw, Settings2 } from "lucide-react";
import { toast } from "sonner";
import type { ProductListItem, StoreSummary } from "@pakcommerce/shared";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { LoadingState } from "@/components/dashboard/loading-state";
import { PageHeader } from "@/components/dashboard/page-header";
import { fetchStockMovements, type StockMovementListResult } from "@/lib/api/inventory";
import { fetchProducts, fetchCurrentWorkspace } from "@/lib/api/products";
import { fetchStores, syncStoreProducts } from "@/lib/api/stores";

import { InventoryKpiCards } from "./inventory-kpi-cards";
import { InventoryStockLevels } from "./inventory-stock-levels";
import { LowStockAlerts } from "./low-stock-alerts";
import { OversellingFlags } from "./overselling-flags";
import { PartnerAccessLog } from "./partner-access-log";
import { StockHistory } from "./stock-history";
import { SyncRules } from "./sync-rules";
import { SyncStatus } from "./sync-status";

interface InventoryData {
  workspaceId: string;
  products: ProductListItem[];
  totalProducts: number;
  lowStockCount: number;
  outOfStockCount: number;
  lowStockItems: ProductListItem[];
  lowStockTotal: number;
  movements: StockMovementListResult;
  stores: StoreSummary[];
}

export function InventoryDashboard() {
  const [data, setData] = React.useState<InventoryData | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [tick, setTick] = React.useState(0);
  const [syncBusy, setSyncBusy] = React.useState(false);

  const refresh = React.useCallback(() => setTick((value) => value + 1), []);

  React.useEffect(() => {
    let ignore = false;

    async function load() {
      setIsLoading(true);
      setError(null);
      try {
        const workspace = await fetchCurrentWorkspace();
        const [
          products,
          lowStockPage,
          outOfStockPage,
          lowStockList,
          movements,
          stores,
        ] = await Promise.all([
          fetchProducts({ workspaceId: workspace.id, statuses: ["active", "draft"], sort: "updated_desc", limit: 50 }),
          fetchProducts({ workspaceId: workspace.id, statuses: ["active", "draft"], inventoryStates: ["low_stock"], limit: 1 }),
          fetchProducts({ workspaceId: workspace.id, statuses: ["active", "draft"], inventoryStates: ["out_of_stock"], limit: 1 }),
          fetchProducts({ workspaceId: workspace.id, statuses: ["active", "draft"], inventoryStates: ["low_stock", "out_of_stock"], sort: "stock_asc", limit: 5 }),
          fetchStockMovements({ workspaceId: workspace.id, limit: 50 }),
          fetchStores(workspace.id),
        ]);
        if (!ignore) {
          setData({
            workspaceId: workspace.id,
            products: products.items,
            totalProducts: products.meta.total,
            lowStockCount: lowStockPage.meta.total,
            outOfStockCount: outOfStockPage.meta.total,
            lowStockItems: lowStockList.items,
            lowStockTotal: lowStockList.meta.total,
            movements,
            stores,
          });
        }
      } catch (err: unknown) {
        if (!ignore) setError(err instanceof Error ? err.message : "Failed to load inventory.");
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    void load();
    return () => {
      ignore = true;
    };
  }, [tick]);

  async function handleSyncAll() {
    if (!data || syncBusy) return;
    const connected = data.stores.filter((store) => store.status === "connected");
    if (connected.length === 0) {
      toast.info("No connected stores to sync.");
      return;
    }
    setSyncBusy(true);
    try {
      const results = await Promise.allSettled(
        connected.map((store) => syncStoreProducts(data.workspaceId, store.id)),
      );
      const succeeded = results.filter((result) => result.status === "fulfilled").length;
      const failed = results.length - succeeded;
      if (failed === 0) {
        toast.success(`Synced ${succeeded} store${succeeded === 1 ? "" : "s"}.`);
      } else if (succeeded > 0) {
        toast.warning(`Synced ${succeeded} store${succeeded === 1 ? "" : "s"}, ${failed} failed.`);
      } else {
        toast.error(`Sync failed for ${failed} store${failed === 1 ? "" : "s"}.`);
      }
      refresh();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Could not sync stores.");
    } finally {
      setSyncBusy(false);
    }
  }

  const connectedStores = data?.stores.filter((store) => store.status === "connected").length ?? 0;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Inventory"
        description="Monitor stock levels, sync status, and inventory history across your connected stores."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={!data || syncBusy || connectedStores === 0}
              onClick={() => void handleSyncAll()}
            >
              <RefreshCw className={syncBusy ? "size-4 animate-spin" : "size-4"} />
              {syncBusy ? "Syncing…" : "Sync All Stores"}
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href="/dashboard/settings">
                <Settings2 className="size-4" />
                Sync Settings
              </Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/dashboard/products">
                <Plus className="size-4" />
                Manage Products
              </Link>
            </Button>
          </div>
        }
      />

      {isLoading && !data ? (
        <LoadingState rows={5} />
      ) : error && !data ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
            <Button size="sm" variant="outline" onClick={refresh}>
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : data ? (
        <>
          <InventoryKpiCards
            totalProducts={data.totalProducts}
            lowStockCount={data.lowStockCount}
            outOfStockCount={data.outOfStockCount}
            movementsCount={data.movements.meta.total}
            connectedStores={connectedStores}
            totalStores={data.stores.length}
          />

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <div className="xl:col-span-7">
              <InventoryStockLevels items={data.products} total={data.totalProducts} />
            </div>
            <div className="xl:col-span-5">
              <SyncStatus stores={data.stores} />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <div className="xl:col-span-6">
              <LowStockAlerts items={data.lowStockItems} total={data.lowStockTotal} />
            </div>
            <div className="xl:col-span-6">
              <OversellingFlags />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <div className="xl:col-span-12">
              <StockHistory movements={data.movements.items} total={data.movements.meta.total} />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <div className="xl:col-span-6">
              <SyncRules workspaceId={data.workspaceId} stores={data.stores} />
            </div>
            <div className="xl:col-span-6">
              <PartnerAccessLog workspaceId={data.workspaceId} stores={data.stores} />
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
