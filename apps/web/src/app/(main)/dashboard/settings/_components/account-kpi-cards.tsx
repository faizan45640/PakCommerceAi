"use client";

import * as React from "react";
import { Package, Store, Users, Zap } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { fetchCustomers } from "@/lib/api/customers";
import { fetchProducts, fetchCurrentWorkspace } from "@/lib/api/products";
import { fetchSalesAgentSettings } from "@/lib/api/sales-agent";
import { fetchStores } from "@/lib/api/stores";

interface AccountStats {
  connectedStores: number;
  totalStores: number;
  productCount: number;
  customerCount: number;
  aiEnabled: boolean;
}

export function AccountKpiCards() {
  const [stats, setStats] = React.useState<AccountStats | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [tick, setTick] = React.useState(0);

  const refresh = React.useCallback(() => setTick((value) => value + 1), []);

  React.useEffect(() => {
    let ignore = false;

    async function load() {
      setIsLoading(true);
      setError(null);
      try {
        const workspace = await fetchCurrentWorkspace();
        const [stores, products, customers, settings] = await Promise.all([
          fetchStores(workspace.id),
          fetchProducts({ workspaceId: workspace.id, limit: 1 }),
          fetchCustomers({ workspaceId: workspace.id, limit: 1 }),
          fetchSalesAgentSettings(workspace.id),
        ]);
        if (!ignore) {
          setStats({
            connectedStores: stores.filter((store) => store.status === "connected").length,
            totalStores: stores.length,
            productCount: products.meta.total,
            customerCount: customers.meta.total,
            aiEnabled: settings.aiEnabled,
          });
        }
      } catch (err: unknown) {
        if (!ignore) setError(err instanceof Error ? err.message : "Failed to load account stats.");
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    void load();
    return () => {
      ignore = true;
    };
  }, [tick]);

  if (error && !stats) {
    return (
      <Card>
        <CardContent className="flex items-center justify-between gap-3 py-4">
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
          <Button size="sm" variant="outline" onClick={refresh}>
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  const value = (n: number | undefined) => (isLoading && n === undefined ? "…" : (n ?? 0).toLocaleString());

  const cards = [
    {
      title: "Connected Stores",
      icon: Store,
      value: isLoading && !stats ? "…" : `${stats?.connectedStores ?? 0}`,
      hint:
        stats && stats.totalStores > 0
          ? `${stats.totalStores} store${stats.totalStores === 1 ? "" : "s"} configured`
          : "No stores connected yet",
    },
    {
      title: "Products",
      icon: Package,
      value: value(stats?.productCount),
      hint: "in your catalog",
    },
    {
      title: "Customers",
      icon: Users,
      value: value(stats?.customerCount),
      hint: "saved customers",
    },
    {
      title: "AI Sales Agent",
      icon: Zap,
      value: isLoading && !stats ? "…" : stats?.aiEnabled ? "On" : "Off",
      hint: stats?.aiEnabled ? "replying on WhatsApp" : "paused — manage in Approvals",
    },
  ];

  return (
    <section className="space-y-5">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <Card key={card.title}>
              <CardHeader>
                <CardDescription>{card.title}</CardDescription>
                <CardAction>
                  <Icon className="size-4 text-muted-foreground" />
                </CardAction>
              </CardHeader>
              <CardContent className="space-y-2">
                <div className="text-3xl leading-none tracking-tight">{card.value}</div>
                <p className="text-muted-foreground text-sm">{card.hint}</p>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </section>
  );
}
