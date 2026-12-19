"use client";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { LoadingState } from "@/components/dashboard/loading-state";
import { PageHeader } from "@/components/dashboard/page-header";
import { useOrdersReport } from "@/hooks/use-orders-report";

import { BestSellingProducts } from "../../orders/_components/best-selling-products";
import { RevenueByChannel } from "../../orders/_components/revenue-by-channel";
import { RevenueByCity } from "../../orders/_components/revenue-by-city";
import { SalesTrendChart } from "../../orders/_components/sales-trend-chart";

export function AnalyticsDashboard() {
  const { report, isLoading, error, refresh } = useOrdersReport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Analytics"
        description="Sales trends, channel mix, and city-level performance across your stores."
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
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <div className="xl:col-span-7">
              <SalesTrendChart report={report} />
            </div>
            <div className="xl:col-span-5">
              <BestSellingProducts />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <div className="xl:col-span-6">
              <RevenueByChannel data={report.revenueByChannel} />
            </div>
            <div className="xl:col-span-6">
              <RevenueByCity data={report.revenueByCity} />
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
