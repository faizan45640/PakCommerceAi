"use client";

import { AlertTriangle, ArrowLeftRight, History, Package, PackageX } from "lucide-react";

import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface InventoryKpiCardsProps {
  totalProducts: number;
  lowStockCount: number;
  outOfStockCount: number;
  movementsCount: number;
  connectedStores: number;
  totalStores: number;
}

export function InventoryKpiCards({
  totalProducts,
  lowStockCount,
  outOfStockCount,
  movementsCount,
  connectedStores,
  totalStores,
}: InventoryKpiCardsProps) {
  const syncValue = totalStores === 0 ? "—" : `${connectedStores}/${totalStores}`;
  const syncHint =
    totalStores === 0
      ? "no stores connected"
      : connectedStores === totalStores
        ? "all getting stock automatically"
        : `${totalStores - connectedStores} not getting stock`;

  const cards = [
    {
      title: "Total Products",
      icon: Package,
      value: totalProducts.toLocaleString(),
      hint: "in your catalog",
    },
    {
      title: "Low Stock Items",
      icon: AlertTriangle,
      value: lowStockCount.toLocaleString(),
      hint: "at or below threshold",
    },
    {
      title: "Out of Stock",
      icon: PackageX,
      value: outOfStockCount.toLocaleString(),
      hint: "need restocking",
    },
    {
      title: "Stock Movements",
      icon: History,
      value: movementsCount.toLocaleString(),
      hint: "recorded adjustments & sales",
    },
    {
      title: "Stores getting stock",
      icon: ArrowLeftRight,
      value: syncValue,
      hint: syncHint,
    },
  ];

  return (
    <section className="space-y-5">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-5">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <Card key={card.title}>
              <CardHeader>
                <CardTitle className="text-sm">{card.title}</CardTitle>
                <CardAction>
                  <Icon className="size-3.5 text-muted-foreground" />
                </CardAction>
              </CardHeader>
              <CardContent>
                <div className="text-3xl text-foreground leading-none tracking-tight">{card.value}</div>
                <div className="mt-1 text-right text-muted-foreground text-xs">{card.hint}</div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </section>
  );
}
