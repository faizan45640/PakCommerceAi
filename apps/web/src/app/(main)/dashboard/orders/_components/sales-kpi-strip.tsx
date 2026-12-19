import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { OrdersReport } from "@/lib/api/orders-report";
import { formatPkr } from "@/lib/currency";

export function SalesKpiStrip({ report }: { report: OrdersReport }) {
  const cards = [
    {
      title: "Total Orders",
      value: report.totalOrders.toLocaleString(),
      hint: report.isPartial
        ? `latest ${report.fetchedOrders.toLocaleString()} loaded`
        : "across all channels",
    },
    {
      title: "Total Revenue",
      value: formatPkr(report.totalRevenueMinor),
      hint: "confirmed, shipped & delivered",
    },
    {
      title: "Avg. Order Value",
      value: formatPkr(report.averageOrderValueMinor),
      hint: `${report.completedOrders.toLocaleString()} revenue orders`,
    },
    {
      title: "Today's Orders",
      value: report.todayOrders.toLocaleString(),
      hint: "created today",
    },
    {
      title: "Pending Orders",
      value: report.pendingOrders.toLocaleString(),
      hint: "draft orders awaiting confirmation",
    },
  ];

  return (
    <div className="overflow-hidden rounded-xl bg-card shadow-xs ring-1 ring-foreground/10">
      <div className="grid divide-y *:data-[slot=card]:rounded-none *:data-[slot=card]:ring-0 md:grid-cols-2 md:divide-x md:divide-y-0 xl:grid-cols-5">
        {cards.map((card) => (
          <Card key={card.title}>
            <CardHeader>
              <CardTitle className="font-normal text-sm">{card.title}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              <div className="truncate text-2xl leading-none tracking-tight">{card.value}</div>
              <div className="text-muted-foreground text-xs">{card.hint}</div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
