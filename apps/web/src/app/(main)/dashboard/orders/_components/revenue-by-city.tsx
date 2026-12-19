"use client";

import { MapPin } from "lucide-react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/dashboard/empty-state";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import type { CityRevenue } from "@/lib/api/orders-report";
import { formatPkr, formatPkrCompact, paisaToPkr } from "@/lib/currency";

const chartConfig = {
  revenue: {
    label: "Revenue",
    color: "var(--chart-3)",
  },
} satisfies ChartConfig;

export function RevenueByCity({ data }: { data: CityRevenue[] }) {
  if (data.length === 0) {
    return (
      <Card className="h-full">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <MapPin className="size-4 text-muted-foreground" />
            Revenue by City
          </CardTitle>
        </CardHeader>
        <CardContent>
          <EmptyState
            title="No city data yet"
            description="City revenue is calculated from the delivery city on confirmed, shipped, and delivered orders."
            className="py-10"
          />
        </CardContent>
      </Card>
    );
  }

  const chartData = data.map((item) => ({
    city: item.city,
    revenue: paisaToPkr(item.revenueMinor),
  }));
  const topCity = data[0];
  const namedCities = data.filter((item) => item.city !== "Others").length;

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <MapPin className="size-4 text-muted-foreground" />
          Revenue by City
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-md bg-muted/50 p-2 text-center">
            <div className="text-xs text-muted-foreground">Top City</div>
            <div className="font-semibold">{topCity?.city}</div>
            <div className="text-sm">{topCity ? formatPkrCompact(topCity.revenueMinor) : "—"}</div>
          </div>
          <div className="rounded-md bg-muted/50 p-2 text-center">
            <div className="text-xs text-muted-foreground">City Coverage</div>
            <div className="font-semibold">{namedCities}</div>
            <div className="text-sm text-muted-foreground">cities</div>
          </div>
        </div>

        <ChartContainer config={chartConfig} className="h-40 w-full">
          <BarChart data={chartData} margin={{ left: 0, right: 0, top: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} strokeDasharray="4 4" />
            <XAxis dataKey="city" axisLine={false} tickLine={false} tick={{ fontSize: 9 }} />
            <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 9 }} />
            <ChartTooltip
              content={
                <ChartTooltipContent
                  formatter={(value) => formatPkr(Math.round(Number(value) * 100))}
                />
              }
            />
            <Bar dataKey="revenue" fill="var(--color-revenue)" radius={4} />
          </BarChart>
        </ChartContainer>

        <div className="flex flex-wrap gap-1">
          {data.map((item) => (
            <Badge key={item.city} variant="outline" className="text-[10px]">
              {item.city}: {formatPkrCompact(item.revenueMinor)} ({item.percentage.toFixed(1)}%)
            </Badge>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
