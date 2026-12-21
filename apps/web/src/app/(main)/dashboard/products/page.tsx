"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, Package, Plus, RefreshCw } from "lucide-react";
import type { Category, ProductListItem, Workspace } from "@pakcommerce/shared";
import { toast } from "sonner";

import { EmptyState } from "@/components/dashboard/empty-state";
import { LoadingState } from "@/components/dashboard/loading-state";
import { PageHeader } from "@/components/dashboard/page-header";
import { QuickStockDialog } from "@/components/inventory/quick-stock-dialog";
import { Button } from "@/components/ui/button";
import { fetchCategories } from "@/lib/api/categories";
import {
  fetchCurrentWorkspace,
  fetchProducts,
} from "@/lib/api/products";
import {
  fetchProductStoreLinks,
  syncSingleProduct,
  type ProductStoreLinkInfo,
} from "@/lib/api/stores";
import { stockSentMessage } from "@/lib/store-sync/sync-log-copy";

import { ProductArchiveDialog } from "./_components/product-archive-dialog";
import { ProductFilters, type ProductSourceFilter } from "./_components/product-filters";
import { ProductKpiCards } from "./_components/product-kpi-cards";
import { ProductTable } from "./_components/product-table";

export default function ProductsPage() {
  const router = useRouter();
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [products, setProducts] = useState<ProductListItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);

  // Filter States
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [stockFilter, setStockFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState<ProductSourceFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [categories, setCategories] = useState<Category[]>([]);
  const [sortBy, setSortBy] = useState("updated_desc");

  // Store Links (Shopify / WooCommerce / PakCommerce only)
  const [storeLinksByProduct, setStoreLinksByProduct] = useState<Record<string, ProductStoreLinkInfo[]>>({});
  const [syncingProductId, setSyncingProductId] = useState<string | null>(null);

  // UI States
  const [isLoading, setIsLoading] = useState(true);
  const [isProductsLoading, setIsProductsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Archive & Quick Stock Dialog State
  const [productToArchive, setProductToArchive] = useState<ProductListItem | null>(null);
  const [productForStock, setProductForStock] = useState<ProductListItem | null>(null);

  // 1. Initial Boot: Load Workspace ONCE on mount
  useEffect(() => {
    let ignore = false;
    async function initWorkspace() {
      try {
        setIsLoading(true);
        setErrorMessage(null);
        const ws = await fetchCurrentWorkspace();
        if (!ignore) {
          setWorkspace(ws);
        }
      } catch (err: unknown) {
        if (!ignore) {
          const msg = err instanceof Error ? err.message : "Unable to load workspace. Please sign in again.";
          setErrorMessage(msg);
        }
      } finally {
        if (!ignore) {
          setIsLoading(false);
        }
      }
    }
    void initWorkspace();
    return () => {
      ignore = true;
    };
  }, []);

  // 2. Load Products whenever workspace or filters change (seamless in-place update)
  const loadProducts = useCallback(
    async (wsId: string) => {
      try {
        setIsProductsLoading(true);
        setErrorMessage(null);

        const statuses = statusFilter !== "all" ? [statusFilter] : undefined;
        const inventoryStates = stockFilter !== "all" ? [stockFilter] : undefined;
        const categoryIds = categoryFilter !== "all" ? [categoryFilter] : undefined;

        const [result, links, loadedCategories] = await Promise.all([
          fetchProducts({
            workspaceId: wsId,
            query: searchQuery.trim() || undefined,
            statuses,
            inventoryStates,
            categoryIds,
            sort: sortBy,
            limit: 100,
          }),
          fetchProductStoreLinks(wsId).catch((err) => {
            console.error("[products] failed to load store links:", err);
            return {};
          }),
          fetchCategories(wsId).catch((err) => {
            console.error("[products] failed to load categories:", err);
            return [];
          }),
        ]);

        setProducts(result.items);
        setTotalCount(result.meta.total);
        setStoreLinksByProduct(links);
        setCategories(loadedCategories);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Failed to load products.";
        setErrorMessage(msg);
      } finally {
        setIsProductsLoading(false);
      }
    },
    [searchQuery, statusFilter, stockFilter, categoryFilter, sortBy],
  );

  // Trigger product fetch when filters change (instant for tabs, debounced for text search)
  useEffect(() => {
    if (!workspace) return;

    const timer = setTimeout(
      () => {
        void loadProducts(workspace.id);
      },
      searchQuery ? 250 : 0,
    );

    return () => clearTimeout(timer);
  }, [workspace, loadProducts, searchQuery]);

  const handleRefresh = () => {
    if (workspace) {
      void loadProducts(workspace.id);
    }
  };

  const visibleProducts = useMemo(() => {
    if (sourceFilter === "all") return products;
    return products.filter((product) => {
      const links = storeLinksByProduct[product.id] ?? [];
      if (sourceFilter === "local") return links.length === 0;
      return links.some((link) => link.provider === sourceFilter);
    });
  }, [products, sourceFilter, storeLinksByProduct]);

  const handleSyncProduct = async (product: ProductListItem) => {
    if (!workspace || syncingProductId) return;
    setSyncingProductId(product.id);
    try {
      const result = await syncSingleProduct(workspace.id, product.id);
      const { text, tone } = stockSentMessage(result);
      toast[tone](`${product.title}: ${text}`);
      void loadProducts(workspace.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't send stock to your stores.");
    } finally {
      setSyncingProductId(null);
    }
  };

  const handleOpenEditPage = (product: ProductListItem) => {
    router.push(`/dashboard/products/${product.id}/edit`);
  };

  // Full Initial Page Loading State
  if (isLoading) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title="Products"
          description="Manage catalog items across connected stores from one workspace."
        />
        <LoadingState rows={6} showMetrics={true} />
      </div>
    );
  }

  // Fatal Workspace Error State
  if (errorMessage && !workspace) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title="Products"
          description="Manage catalog items across connected stores from one workspace."
        />
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-destructive/20 bg-destructive/5 p-8 text-center">
          <AlertCircle className="size-10 text-destructive" />
          <div className="space-y-1">
            <h3 className="font-semibold text-base">Unable to connect to workspace</h3>
            <p className="max-w-md text-muted-foreground text-sm">{errorMessage}</p>
          </div>
          <Button onClick={handleRefresh} variant="outline" className="mt-2">
            <RefreshCw className="size-4 mr-2" />
            Try Again
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Top Header with Add Product CTA */}
      <PageHeader
        title="Products"
        description="Your main catalog. Stock you set here goes to your connected stores automatically."
        actions={
          <Button asChild className="shadow-xs">
            <Link href="/dashboard/products/new">
              <Plus className="size-4 mr-1.5" />
              Add Product
            </Link>
          </Button>
        }
      />

      {/* KPI Overview */}
      <ProductKpiCards items={products} total={totalCount} />

      {/* Search and Polaris Segmented Filter Toolbar */}
      <ProductFilters
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        statusFilter={statusFilter}
        onStatusChange={setStatusFilter}
        stockFilter={stockFilter}
        onStockChange={setStockFilter}
        sourceFilter={sourceFilter}
        onSourceChange={setSourceFilter}
        categories={categories}
        categoryFilter={categoryFilter}
        onCategoryChange={setCategoryFilter}
        sortBy={sortBy}
        onSortChange={setSortBy}
        onRefresh={handleRefresh}
        isLoading={isProductsLoading}
        totalCount={totalCount}
      />

      {/* Content Area: Products Loading / Error / Empty / Table */}
      {isProductsLoading && products.length === 0 ? (
        <LoadingState rows={5} showMetrics={false} />
      ) : errorMessage ? (
        <div className="flex items-center justify-between rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          <div className="flex items-center gap-2">
            <AlertCircle className="size-5 shrink-0" />
            <span>{errorMessage}</span>
          </div>
          <Button size="sm" variant="outline" onClick={handleRefresh}>
            Retry
          </Button>
        </div>
      ) : visibleProducts.length === 0 ? (
        <EmptyState
          title={searchQuery || statusFilter !== "all" || stockFilter !== "all" || sourceFilter !== "all" ? "No matching products" : "No products yet"}
          description={
            searchQuery || statusFilter !== "all" || stockFilter !== "all" || sourceFilter !== "all"
              ? "Try adjusting your search query or filters to find what you're looking for."
              : "Start by adding your first product with prices in PKR and inventory counts. Once it's listed on a store, its stock goes there automatically."
          }
          icon={<Package className="size-6 text-muted-foreground" />}
          action={
            searchQuery || statusFilter !== "all" || stockFilter !== "all" || sourceFilter !== "all" ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setSearchQuery("");
                  setStatusFilter("all");
                  setStockFilter("all");
                  setSourceFilter("all");
                  setCategoryFilter("all");
                }}
              >
                Reset Filters
              </Button>
            ) : (
              <Button asChild size="sm">
                <Link href="/dashboard/products/new">
                  <Plus className="size-4 mr-1.5" />
                  Add Your First Product
                </Link>
              </Button>
            )
          }
        />
      ) : (
        <ProductTable
          products={visibleProducts}
          categories={categories}
          storeLinksByProduct={storeLinksByProduct}
          syncingProductId={syncingProductId}
          onSyncProduct={(p) => void handleSyncProduct(p)}
          onAdjustStock={(p) => setProductForStock(p)}
          onEdit={handleOpenEditPage}
          onArchive={(p) => setProductToArchive(p)}
        />
      )}

      {workspace ? (
        <QuickStockDialog
          workspaceId={workspace.id}
          productId={productForStock?.id ?? null}
          productTitle={productForStock?.title}
          hasLinkedStores={
            productForStock ? (storeLinksByProduct[productForStock.id]?.length ?? 0) > 0 : false
          }
          onClose={() => setProductForStock(null)}
          onSaved={handleRefresh}
        />
      ) : null}

      {/* Product Archive Confirmation Modal (kept light & contextual) */}
      <ProductArchiveDialog
        product={productToArchive}
        open={Boolean(productToArchive)}
        onOpenChange={(open) => {
          if (!open) setProductToArchive(null);
        }}
        onSuccess={handleRefresh}
      />
    </div>
  );
}
