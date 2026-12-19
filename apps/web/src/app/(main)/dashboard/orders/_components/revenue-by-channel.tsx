"use client";

import { TrendingUp } from "lucide-react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/dashboard/empty-state";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import type { ChannelRevenue } from "@/lib/api/orders-report";
import { formatPkr, formatPkrCompact, paisaToPkr } from "@/lib/currency";

const chartConfig = {
  revenue: {
    label: "Revenue",
    color: "var(--chart-1)",
  },
} satisfies ChartConfig;

export function RevenueByChannel({ data }: { data: ChannelRevenue[] }) {
  if (data.length === 0) {
    return (
      <Card className="h-full">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <TrendingUp className="size-4 text-muted-foreground" />
            Revenue by Channel
          </CardTitle>
        </CardHeader>
        <CardContent>
          <EmptyState
            title="No revenue yet"
            description="Channel revenue is calculated from confirmed, shipped, and delivered orders."
            className="py-10"
          />
        </CardContent>
      </Card>
    );
  }

  const chartData = data.map((item) => ({
    channel: item.label,
    revenue: paisaToPkr(item.revenueMinor),
    orders: item.orders,
  }));
  const totalRevenueMinor = data.reduce((sum, item) => sum + item.revenueMinor, 0);
  const topChannel = data[0];

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <TrendingUp className="size-4 text-muted-foreground" />
          Revenue by Channel
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-2xl font-semibold leading-none tracking-tight">
              {formatPkrCompact(totalRevenueMinor)}
            </div>
            <div className="text-muted-foreground text-xs">Total Revenue</div>
          </div>
          {topChannel ? (
            <div className="text-right">
              <div className="font-medium text-sm">{topChannel.label}</div>
              <div className="text-muted-foreground text-xs">
                Top channel • {topChannel.percentage.toFixed(1)}%
              </div>
            </div>
          ) : null}
        </div>

        <ChartContainer config={chartConfig} className="h-48 w-full">
          <BarChart data={chartData} layout="vertical" margin={{ left: 0, right: 0, top: 0, bottom: 0 }}>
            <CartesianGrid horizontal={false} strokeDasharray="4 4" />
            <XAxis type="number" hide />
            <YAxis
              dataKey="channel"
              axisLine={false}
              tickLine={false}
              tickMargin={8}
              tick={{ fontSize: 11 }}
              type="category"
              width={84}
            />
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

        <div className="flex flex-wrap gap-2">
          {data.map((item) => (
            <div key={item.channel} className="min-w-[80px] flex-1 rounded-md bg-muted/50 p-1.5 text-center">
              <div className="text-muted-foreground text-xs">{item.label}</div>
              <div className="font-semibold text-sm">{formatPkrCompact(item.revenueMinor)}</div>
              <div className="text-muted-foreground text-[10px]">
                {item.orders} order{item.orders === 1 ? "" : "s"} • {item.percentage.toFixed(1)}%
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
