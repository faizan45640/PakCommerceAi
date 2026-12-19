import type { OrderChannel, OrderStatus } from "@pakcommerce/shared";
import { addDays, format, startOfDay, subDays } from "date-fns";

import { fetchOrders, type OrderListItemWithAi } from "./orders";

const PAGE_LIMIT = 100;
const MAX_PAGES = 10;
const TREND_DAYS = 30;
const CITY_LIMIT = 6;

export const REPORT_STATUS_ORDER: readonly OrderStatus[] = [
  "draft",
  "confirmed",
  "shipped",
  "delivered",
  "returned",
  "cancelled",
];

const REVENUE_STATUSES = new Set<OrderStatus>(["confirmed", "shipped", "delivered"]);

const CHANNEL_LABELS: Record<OrderChannel, string> = {
  whatsapp: "WhatsApp",
  shopify: "Shopify",
  woocommerce: "WooCommerce",
  instagram: "Instagram",
  facebook: "Facebook",
  manual: "Manual",
};

export interface StatusCount {
  status: OrderStatus;
  count: number;
}

export interface ChannelRevenue {
  channel: OrderChannel;
  label: string;
  revenueMinor: number;
  orders: number;
  percentage: number;
}

export interface CityRevenue {
  city: string;
  revenueMinor: number;
  orders: number;
  percentage: number;
}

export interface TrendPoint {
  date: string;
  revenueMinor: number;
  orders: number;
}

export interface OrdersReport {
  workspaceId: string;
  fetchedOrders: number;
  totalOrders: number;
  isPartial: boolean;
  statusCounts: Record<OrderStatus, number>;
  statusBreakdown: StatusCount[];
  deliveredPercentage: number;
  totalRevenueMinor: number;
  completedOrders: number;
  averageOrderValueMinor: number;
  todayOrders: number;
  pendingOrders: number;
  draftOrders: OrderListItemWithAi[];
  recentOrders: OrderListItemWithAi[];
  revenueByChannel: ChannelRevenue[];
  revenueByCity: CityRevenue[];
  salesTrend: TrendPoint[];
}

export interface BuildOrdersReportInput {
  workspaceId: string;
  orders: OrderListItemWithAi[];
  totalOrders: number;
  now?: Date;
}

function percentage(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.round((part / whole) * 1000) / 10;
}

function emptyStatusCounts(): Record<OrderStatus, number> {
  return {
    draft: 0,
    confirmed: 0,
    shipped: 0,
    delivered: 0,
    cancelled: 0,
    returned: 0,
  };
}

export function buildOrdersReport({
  workspaceId,
  orders,
  totalOrders,
  now = new Date(),
}: BuildOrdersReportInput): OrdersReport {
  const statusCounts = emptyStatusCounts();
  const channelTotals = new Map<OrderChannel, { revenueMinor: number; orders: number }>();
  const cityTotals = new Map<string, { revenueMinor: number; orders: number }>();

  const todayKey = format(now, "yyyy-MM-dd");
  const trendStart = startOfDay(subDays(now, TREND_DAYS - 1));
  const trendMap = new Map<string, { revenueMinor: number; orders: number }>();
  for (let i = 0; i < TREND_DAYS; i += 1) {
    trendMap.set(format(addDays(trendStart, i), "yyyy-MM-dd"), { revenueMinor: 0, orders: 0 });
  }

  let totalRevenueMinor = 0;
  let completedOrders = 0;
  let todayOrders = 0;

  for (const order of orders) {
    statusCounts[order.status] += 1;

    const createdAt = new Date(order.createdAt);
    const dayKey = format(createdAt, "yyyy-MM-dd");
    if (dayKey === todayKey) todayOrders += 1;

    if (!REVENUE_STATUSES.has(order.status)) continue;

    const amount = order.total.amountMinor;
    totalRevenueMinor += amount;
    completedOrders += 1;

    const channel = channelTotals.get(order.channel) ?? { revenueMinor: 0, orders: 0 };
    channel.revenueMinor += amount;
    channel.orders += 1;
    channelTotals.set(order.channel, channel);

    const city = order.customerCity.trim() || "Unknown";
    const cityTotal = cityTotals.get(city) ?? { revenueMinor: 0, orders: 0 };
    cityTotal.revenueMinor += amount;
    cityTotal.orders += 1;
    cityTotals.set(city, cityTotal);

    const trendPoint = trendMap.get(dayKey);
    if (trendPoint) {
      trendPoint.revenueMinor += amount;
      trendPoint.orders += 1;
    }
  }

  const revenueByChannel: ChannelRevenue[] = [...channelTotals.entries()]
    .map(([channel, totals]) => ({
      channel,
      label: CHANNEL_LABELS[channel],
      revenueMinor: totals.revenueMinor,
      orders: totals.orders,
      percentage: percentage(totals.revenueMinor, totalRevenueMinor),
    }))
    .sort((a, b) => b.revenueMinor - a.revenueMinor);

  const sortedCities = [...cityTotals.entries()]
    .map(([city, totals]) => ({
      city,
      revenueMinor: totals.revenueMinor,
      orders: totals.orders,
    }))
    .sort((a, b) => b.revenueMinor - a.revenueMinor || a.city.localeCompare(b.city));

  let revenueByCity: CityRevenue[];
  if (sortedCities.length <= CITY_LIMIT) {
    revenueByCity = sortedCities.map((city) => ({
      ...city,
      percentage: percentage(city.revenueMinor, totalRevenueMinor),
    }));
  } else {
    const top = sortedCities.slice(0, CITY_LIMIT);
    const rest = sortedCities.slice(CITY_LIMIT);
    const otherRevenue = rest.reduce((sum, city) => sum + city.revenueMinor, 0);
    const otherOrders = rest.reduce((sum, city) => sum + city.orders, 0);
    revenueByCity = [
      ...top,
      { city: "Others", revenueMinor: otherRevenue, orders: otherOrders },
    ].map((city) => ({
      ...city,
      percentage: percentage(city.revenueMinor, totalRevenueMinor),
    }));
  }

  const salesTrend: TrendPoint[] = [...trendMap.entries()].map(([date, point]) => ({
    date,
    revenueMinor: point.revenueMinor,
    orders: point.orders,
  }));

  const sortedByCreatedDesc = [...orders].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
  const draftOrders = orders
    .filter((order) => order.status === "draft")
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    .slice(0, 5);

  const statusBreakdown = REPORT_STATUS_ORDER.map((status) => ({
    status,
    count: statusCounts[status],
  }));
  const breakdownTotal = statusBreakdown.reduce((sum, item) => sum + item.count, 0);

  return {
    workspaceId,
    fetchedOrders: orders.length,
    totalOrders,
    isPartial: orders.length < totalOrders,
    statusCounts,
    statusBreakdown,
    deliveredPercentage: percentage(statusCounts.delivered, breakdownTotal),
    totalRevenueMinor,
    completedOrders,
    averageOrderValueMinor: completedOrders > 0 ? Math.round(totalRevenueMinor / completedOrders) : 0,
    todayOrders,
    pendingOrders: statusCounts.draft,
    draftOrders,
    recentOrders: sortedByCreatedDesc.slice(0, 5),
    revenueByChannel,
    revenueByCity,
    salesTrend,
  };
}

export async function fetchOrdersReport(workspaceId: string): Promise<OrdersReport> {
  const first = await fetchOrders({ workspaceId, sort: "newest", limit: PAGE_LIMIT });
  const orders = [...first.items];
  const totalOrders = first.meta.total;
  let cursor = first.nextCursor ?? null;
  let pages = 1;

  while (cursor && pages < MAX_PAGES) {
    const page = await fetchOrders({ workspaceId, sort: "newest", limit: PAGE_LIMIT, cursor });
    orders.push(...page.items);
    cursor = page.nextCursor ?? null;
    pages += 1;
  }

  return buildOrdersReport({ workspaceId, orders, totalOrders });
}
