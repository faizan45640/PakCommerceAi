"use client";

import { format } from "date-fns";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/dashboard/empty-state";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import type { OrdersReport, TrendPoint } from "@/lib/api/orders-report";
import { formatPkr, formatPkrCompact, paisaToPkr } from "@/lib/currency";

const chartConfig = {
  revenue: {
    label: "Revenue",
    color: "var(--chart-1)",
  },
} satisfies ChartConfig;

function parseDay(value: string): Date {
  return new Date(`${value}T00:00:00`);
}

function formatDayLabel(value: string): string {
  return format(parseDay(value), "MMM d");
}

function formatTooltipDay(value: string): string {
  return format(parseDay(value), "MMMM d, yyyy");
}

function formatYAxisTick(value: number): string {
  return formatPkrCompact(Math.round(value * 100));
}

export function SalesTrendChart({ report }: { report: OrdersReport }) {
  const trend: TrendPoint[] = report.salesTrend;
  const totalRevenueMinor = trend.reduce((sum, point) => sum + point.revenueMinor, 0);
  const totalOrders = trend.reduce((sum, point) => sum + point.orders, 0);
  const averageDailyMinor = trend.length > 0 ? Math.round(totalRevenueMinor / trend.length) : 0;

  if (totalRevenueMinor === 0 && totalOrders === 0) {
    return (
      <Card className="h-full">
        <CardHeader>
          <CardTitle>Sales Trend</CardTitle>
          <CardDescription>Daily revenue and order volume over the last 30 days</CardDescription>
        </CardHeader>
        <CardContent>
          <EmptyState
            title="No sales in the last 30 days"
            description="Confirmed, shipped, and delivered orders will chart here as your shop makes sales."
            className="py-10"
          />
        </CardContent>
      </Card>
    );
  }

  const chartData = trend.map((point) => ({
    date: point.date,
    revenue: paisaToPkr(point.revenueMinor),
    orders: point.orders,
  }));

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>Sales Trend</CardTitle>
        <CardDescription>Daily revenue and order volume over the last 30 days</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="mb-4 grid grid-cols-3 gap-2">
          <div className="rounded-md bg-muted/50 p-2 text-center">
            <div className="text-xs text-muted-foreground">Total Revenue</div>
            <div className="font-semibold text-lg">{formatPkrCompact(totalRevenueMinor)}</div>
          </div>
          <div className="rounded-md bg-muted/50 p-2 text-center">
            <div className="text-xs text-muted-foreground">Total Orders</div>
            <div className="font-semibold text-lg">{totalOrders.toLocaleString()}</div>
          </div>
          <div className="rounded-md bg-muted/50 p-2 text-center">
            <div className="text-xs text-muted-foreground">Avg. Daily Revenue</div>
            <div className="font-semibold text-lg">{formatPkr(averageDailyMinor)}</div>
          </div>
        </div>

        <ChartContainer config={chartConfig} className="h-64 w-full">
          <AreaChart data={chartData} margin={{ left: 0, right: 0, top: 10, bottom: 0 }}>
            <defs>
              <linearGradient id="revenueGradient" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="var(--color-revenue)" stopOpacity={0.3} />
                <stop offset="95%" stopColor="var(--color-revenue)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} strokeDasharray="4 4" />
            <XAxis
              dataKey="date"
              axisLine={false}
              tickLine={false}
              tickMargin={8}
              tick={{ fontSize: 10 }}
              tickFormatter={formatDayLabel}
              minTickGap={48}
            />
            <YAxis
              axisLine={false}
              tickLine={false}
              tickMargin={8}
              tick={{ fontSize: 10 }}
              tickFormatter={(value) => formatYAxisTick(Number(value))}
            />
            <ChartTooltip
              content={
                <ChartTooltipContent
                  labelFormatter={(value) => formatTooltipDay(String(value))}
                  formatter={(value) => formatPkr(Math.round(Number(value) * 100))}
                />
              }
            />
            <Area
              type="monotone"
              dataKey="revenue"
              stroke="var(--color-revenue)"
              fill="url(#revenueGradient)"
              strokeWidth={2}
            />
          </AreaChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}
