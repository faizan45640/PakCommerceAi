"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeftRight, Plus } from "lucide-react";
import { toast } from "sonner";
import type { ProductListItem, StoreSummary } from "@pakcommerce/shared";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { LoadingState } from "@/components/dashboard/loading-state";
import { PageHeader } from "@/components/dashboard/page-header";
import { QuickStockDialog } from "@/components/inventory/quick-stock-dialog";
import { StockConflictsCard } from "@/components/store-sync/stock-conflicts-card";
import { fetchStockMovements, type StockMovementListResult } from "@/lib/api/inventory";
import { fetchProducts, fetchCurrentWorkspace } from "@/lib/api/products";
import {
  fetchProductStoreLinks,
  fetchStores,
  syncSingleProduct,
  type ProductStoreLinkInfo,
} from "@/lib/api/stores";
import { stockSentMessage } from "@/lib/store-sync/sync-log-copy";

import { InventoryKpiCards } from "./inventory-kpi-cards";
import { InventoryStockLevels } from "./inventory-stock-levels";
import { LowStockAlerts } from "./low-stock-alerts";
import { StockHistory } from "./stock-history";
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
  storeLinksByProduct: Record<string, ProductStoreLinkInfo[]>;
}

export function InventoryDashboard() {
  const [data, setData] = React.useState<InventoryData | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [tick, setTick] = React.useState(0);
  const [stockTarget, setStockTarget] = React.useState<ProductListItem | null>(null);
  const [syncingProductId, setSyncingProductId] = React.useState<string | null>(null);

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
          storeLinksByProduct,
        ] = await Promise.all([
          fetchProducts({ workspaceId: workspace.id, statuses: ["active", "draft"], sort: "updated_desc", limit: 50 }),
          fetchProducts({ workspaceId: workspace.id, statuses: ["active", "draft"], inventoryStates: ["low_stock"], limit: 1 }),
          fetchProducts({ workspaceId: workspace.id, statuses: ["active", "draft"], inventoryStates: ["out_of_stock"], limit: 1 }),
          fetchProducts({ workspaceId: workspace.id, statuses: ["active", "draft"], inventoryStates: ["low_stock", "out_of_stock"], sort: "stock_asc", limit: 5 }),
          fetchStockMovements({ workspaceId: workspace.id, limit: 50 }),
          fetchStores(workspace.id),
          fetchProductStoreLinks(workspace.id).catch(() => ({})),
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
            storeLinksByProduct,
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

  const connectedStores = data?.stores.filter((store) => store.status === "connected").length ?? 0;

  async function handleSyncProduct(product: ProductListItem) {
    if (!data || syncingProductId) return;
    setSyncingProductId(product.id);
    try {
      const result = await syncSingleProduct(data.workspaceId, product.id);
      const { text, tone } = stockSentMessage(result);
      toast[tone](`${product.title}: ${text}`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't send stock to your stores.");
    } finally {
      setSyncingProductId(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Inventory"
        description="Stock levels, stock problems that need you, and the history of every stock change."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild size="sm" variant="outline">
              <Link href="/dashboard/store-sync">
                <ArrowLeftRight className="size-4" />
                Store Sync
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
              <InventoryStockLevels
                items={data.products}
                total={data.totalProducts}
                storeLinksByProduct={data.storeLinksByProduct}
                syncingProductId={syncingProductId}
                onAdjustStock={(product) => setStockTarget(product)}
                onSyncProduct={(product) => void handleSyncProduct(product)}
              />
            </div>
            <div className="xl:col-span-5">
              <SyncStatus stores={data.stores} />
            </div>
          </div>

          <QuickStockDialog
            workspaceId={data.workspaceId}
            productId={stockTarget?.id ?? null}
            productTitle={stockTarget?.title}
            hasLinkedStores={
              stockTarget ? (data.storeLinksByProduct[stockTarget.id]?.length ?? 0) > 0 : false
            }
            onClose={() => setStockTarget(null)}
            onSaved={refresh}
          />

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <div className="xl:col-span-6">
              <LowStockAlerts items={data.lowStockItems} total={data.lowStockTotal} />
            </div>
            <div className="xl:col-span-6">
              <StockConflictsCard
                workspaceId={data.workspaceId}
                className="h-full"
                onResolved={(resolution) => {
                  // Keeping the store's number changed PakCommerce stock: reload the counts.
                  if (resolution === "keep_store") refresh();
                }}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <div className="xl:col-span-12">
              <StockHistory movements={data.movements.items} total={data.movements.meta.total} />
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
