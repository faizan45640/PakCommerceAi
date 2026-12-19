"use client";

import Link from "next/link";
import { Plus } from "lucide-react";

import { LoadingState } from "@/components/dashboard/loading-state";
import { PageHeader } from "@/components/dashboard/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useOrdersReport } from "@/hooks/use-orders-report";

import { OrderStatusBreakdown } from "./order-status-breakdown";
import { OrdersTable } from "./orders-table/table";
import { PendingOrdersQueue } from "./pending-orders-queue";
import { RecentOrdersList } from "./recent-orders-list";
import { SalesKpiStrip } from "./sales-kpi-strip";

export function OrdersPageClient({ customerId }: { customerId?: string }) {
  const { report, isLoading, error, refresh } = useOrdersReport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Orders"
        description="Track orders, pending work, and fulfillment status across connected channels."
        actions={
          <Button asChild>
            <Link href="/dashboard/orders/new">
              <Plus className="size-4" />
              New order
            </Link>
          </Button>
        }
      />

      {isLoading && !report ? (
        <LoadingState rows={4} />
      ) : error && !report ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
            <Button size="sm" variant="outline" onClick={refresh}>
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : report ? (
        <>
          <SalesKpiStrip report={report} />

          <Tabs defaultValue={customerId ? "orders" : "overview"} className="flex flex-col gap-4">
            <TabsList className="gap-1">
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="orders">All Orders</TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className="flex flex-col gap-4">
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
                <div className="xl:col-span-5">
                  <OrderStatusBreakdown report={report} />
                </div>
                <div className="xl:col-span-7">
                  <PendingOrdersQueue report={report} onChanged={refresh} />
                </div>
              </div>

              <RecentOrdersList report={report} />
            </TabsContent>

            <TabsContent value="orders" className="flex flex-col gap-4">
              <OrdersTable key={customerId ?? "all"} customerId={customerId} />
            </TabsContent>
          </Tabs>
        </>
      ) : null}
    </div>
  );
}
