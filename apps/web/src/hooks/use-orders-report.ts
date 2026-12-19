"use client";

import * as React from "react";

import { fetchOrdersReport, type OrdersReport } from "@/lib/api/orders-report";
import { fetchCurrentWorkspace } from "@/lib/api/products";

export interface UseOrdersReportResult {
  report: OrdersReport | null;
  isLoading: boolean;
  error: string | null;
  refresh: () => void;
}

export function useOrdersReport(): UseOrdersReportResult {
  const [report, setReport] = React.useState<OrdersReport | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [tick, setTick] = React.useState(0);

  const refresh = React.useCallback(() => setTick((value) => value + 1), []);

  React.useEffect(() => {
    let ignore = false;

    async function load() {
      setIsLoading(true);
      setError(null);
      try {
        const workspace = await fetchCurrentWorkspace();
        const data = await fetchOrdersReport(workspace.id);
        if (!ignore) setReport(data);
      } catch (err: unknown) {
        if (!ignore) setError(err instanceof Error ? err.message : "Failed to load orders overview.");
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    void load();
    return () => {
      ignore = true;
    };
  }, [tick]);

  return { report, isLoading, error, refresh };
}
