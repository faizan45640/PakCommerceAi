import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OrderChannel, OrderStatus } from "@pakcommerce/shared";

import type { OrderListItemWithAi } from "./orders";
import { fetchOrders } from "./orders";
import { buildOrdersReport, fetchOrdersReport } from "./orders-report";

vi.mock("./orders", () => ({ fetchOrders: vi.fn() }));

const NOW = new Date(2026, 5, 15, 12, 0, 0);

function order(
  id: string,
  status: OrderStatus,
  createdAt: Date,
  overrides: {
    channel?: OrderChannel;
    city?: string;
    totalMinor?: number;
  } = {},
): OrderListItemWithAi {
  const totalMinor = overrides.totalMinor ?? 100_000;
  return {
    id,
    status,
    channel: overrides.channel ?? "whatsapp",
    customerCity: overrides.city ?? "Lahore",
    customerName: "Buyer",
    total: { amountMinor: totalMinor, currency: "PKR" },
    createdAt: createdAt.toISOString(),
  } as unknown as OrderListItemWithAi;
}

describe("buildOrdersReport", () => {
  it("aggregates statuses, revenue, channels, cities, and trend", () => {
    const today = new Date(2026, 5, 15, 9, 0, 0);
    const yesterday = new Date(2026, 5, 14, 9, 0, 0);
    const report = buildOrdersReport({
      workspaceId: "w1",
      now: NOW,
      totalOrders: 5,
      orders: [
        order("o1", "delivered", today, { totalMinor: 300_000, city: "Karachi", channel: "whatsapp" }),
        order("o2", "confirmed", yesterday, { totalMinor: 100_000, city: "Lahore", channel: "shopify" }),
        order("o3", "draft", today, { totalMinor: 50_000, city: "Karachi", channel: "manual" }),
        order("o4", "cancelled", yesterday, { totalMinor: 70_000 }),
        order("o5", "returned", yesterday, { totalMinor: 20_000 }),
      ],
    });

    expect(report.statusCounts).toEqual({
      draft: 1,
      confirmed: 1,
      shipped: 0,
      delivered: 1,
      cancelled: 1,
      returned: 1,
    });
    expect(report.totalRevenueMinor).toBe(400_000);
    expect(report.completedOrders).toBe(2);
    expect(report.averageOrderValueMinor).toBe(200_000);
    expect(report.todayOrders).toBe(2);
    expect(report.pendingOrders).toBe(1);
    expect(report.deliveredPercentage).toBe(20);
    expect(report.isPartial).toBe(false);
    expect(report.draftOrders.map((item) => item.id)).toEqual(["o3"]);
    expect(report.recentOrders.map((item) => item.id)).toEqual(["o1", "o3", "o2", "o4", "o5"]);

    expect(report.revenueByChannel).toEqual([
      { channel: "whatsapp", label: "WhatsApp", revenueMinor: 300_000, orders: 1, percentage: 75 },
      { channel: "shopify", label: "Shopify", revenueMinor: 100_000, orders: 1, percentage: 25 },
    ]);
    expect(report.revenueByCity).toEqual([
      { city: "Karachi", revenueMinor: 300_000, orders: 1, percentage: 75 },
      { city: "Lahore", revenueMinor: 100_000, orders: 1, percentage: 25 },
    ]);

    expect(report.salesTrend).toHaveLength(30);
    expect(report.salesTrend.at(-1)).toEqual({
      date: "2026-06-15",
      revenueMinor: 300_000,
      orders: 1,
    });
    expect(report.salesTrend.at(-2)).toEqual({
      date: "2026-06-14",
      revenueMinor: 100_000,
      orders: 1,
    });
  });

  it("handles empty orders and partial pages", () => {
    const report = buildOrdersReport({ workspaceId: "w1", now: NOW, orders: [], totalOrders: 250 });

    expect(report.totalOrders).toBe(250);
    expect(report.fetchedOrders).toBe(0);
    expect(report.isPartial).toBe(true);
    expect(report.totalRevenueMinor).toBe(0);
    expect(report.averageOrderValueMinor).toBe(0);
    expect(report.deliveredPercentage).toBe(0);
    expect(report.revenueByChannel).toEqual([]);
    expect(report.revenueByCity).toEqual([]);
    expect(report.salesTrend).toHaveLength(30);
    expect(report.salesTrend.every((point) => point.revenueMinor === 0)).toBe(true);
  });

  it("groups cities beyond the top six into Others", () => {
    const cities = ["Karachi", "Lahore", "Islamabad", "Rawalpindi", "Faisalabad", "Multan", "Peshawar", "Quetta"];
    const report = buildOrdersReport({
      workspaceId: "w1",
      now: NOW,
      totalOrders: cities.length,
      orders: cities.map((city, index) =>
        order(`o${index}`, "delivered", NOW, { city, totalMinor: (cities.length - index) * 10_000 }),
      ),
    });

    expect(report.revenueByCity).toHaveLength(7);
    expect(report.revenueByCity.slice(0, 6).map((city) => city.city)).toEqual(cities.slice(0, 6));
    expect(report.revenueByCity[6]).toEqual({
      city: "Others",
      revenueMinor: 30_000,
      orders: 2,
      percentage: 8.3,
    });
  });
});

describe("fetchOrdersReport", () => {
  beforeEach(() => vi.mocked(fetchOrders).mockReset());

  it("follows cursors up to the page cap", async () => {
    for (let page = 1; page <= 10; page += 1) {
      vi.mocked(fetchOrders).mockResolvedValueOnce({
        items: [order(`o${page}`, "delivered", NOW)],
        meta: { page, pageSize: 100, total: 1000 },
        nextCursor: page < 10 ? `cursor-${page + 1}` : "cursor-11",
      });
    }

    const report = await fetchOrdersReport("w1");

    expect(fetchOrders).toHaveBeenCalledTimes(10);
    expect(vi.mocked(fetchOrders).mock.calls[0][0]).toEqual({ workspaceId: "w1", sort: "newest", limit: 100 });
    expect(vi.mocked(fetchOrders).mock.calls[1][0]).toEqual({
      workspaceId: "w1",
      sort: "newest",
      limit: 100,
      cursor: "cursor-2",
    });
    expect(report.fetchedOrders).toBe(10);
    expect(report.totalOrders).toBe(1000);
    expect(report.isPartial).toBe(true);
  });
});
