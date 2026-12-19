"use client";

import { Star } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/dashboard/empty-state";

export function BestSellingProducts() {
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <Star className="size-4 text-muted-foreground" />
          Best-Selling Products
        </CardTitle>
      </CardHeader>
      <CardContent>
        <EmptyState
          title="Best-selling products aren't available yet"
          description="Product-level sales aggregation needs order-item analytics, which the orders API doesn't expose yet."
          className="py-10"
        />
      </CardContent>
    </Card>
  );
}
