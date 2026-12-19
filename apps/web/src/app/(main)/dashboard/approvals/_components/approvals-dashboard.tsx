"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { LoadingState } from "@/components/dashboard/loading-state";
import { PageHeader } from "@/components/dashboard/page-header";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { fetchConversations, type ConversationListResult } from "@/lib/api/conversations";
import { fetchOrders, type OrderListResult } from "@/lib/api/orders";
import { fetchCurrentWorkspace } from "@/lib/api/products";
import { fetchSalesAgentSettings, type SalesAgentSettings } from "@/lib/api/sales-agent";

import { AutoApprovalRules } from "./auto-approval-rules";
import { DraftOrdersQueue } from "./draft-orders-queue";
import { HumanHandoffAlerts } from "./human-handoff-alerts";

interface ApprovalsData {
  workspaceId: string;
  drafts: OrderListResult;
  handoffs: ConversationListResult;
  settings: SalesAgentSettings;
}

export function ApprovalsDashboard() {
  const [data, setData] = React.useState<ApprovalsData | null>(null);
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
        const [drafts, handoffs, settings] = await Promise.all([
          fetchOrders({ workspaceId: workspace.id, statuses: ["draft"], sort: "newest", limit: 50 }),
          fetchConversations({ workspaceId: workspace.id, states: ["human_takeover"], limit: 50 }),
          fetchSalesAgentSettings(workspace.id),
        ]);
        if (!ignore) setData({ workspaceId: workspace.id, drafts, handoffs, settings });
      } catch (err: unknown) {
        if (!ignore) setError(err instanceof Error ? err.message : "Failed to load approvals.");
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    void load();
    return () => {
      ignore = true;
    };
  }, [tick]);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Approvals"
        description="Review draft orders, handoff alerts, and auto-approval settings before they affect the business."
        actions={<StatusBadge label="Human-in-loop" tone="warning" />}
      />

      {isLoading && !data ? (
        <LoadingState rows={4} />
      ) : error && !data ? (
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
      ) : data ? (
        <Tabs defaultValue="drafts" className="flex flex-col gap-4">
          <TabsList className="gap-1">
            <TabsTrigger value="drafts">
              Draft Orders{data.drafts.meta.total > 0 ? ` (${data.drafts.meta.total})` : ""}
            </TabsTrigger>
            <TabsTrigger value="handoffs">
              Handoff Alerts{data.handoffs.meta.total > 0 ? ` (${data.handoffs.meta.total})` : ""}
            </TabsTrigger>
            <TabsTrigger value="rules">Auto-Approval Rules</TabsTrigger>
          </TabsList>

          <TabsContent value="drafts" className="flex flex-col gap-4">
            <DraftOrdersQueue
              workspaceId={data.workspaceId}
              orders={data.drafts.items}
              total={data.drafts.meta.total}
              onChanged={refresh}
            />
          </TabsContent>

          <TabsContent value="handoffs" className="flex flex-col gap-4">
            <HumanHandoffAlerts conversations={data.handoffs.items} />
          </TabsContent>

          <TabsContent value="rules" className="flex flex-col gap-4">
            <AutoApprovalRules
              key={`${data.settings.aiEnabled}-${data.settings.autoConfirmOrders}`}
              workspaceId={data.workspaceId}
              settings={data.settings}
              onSaved={(next) => setData((prev) => (prev ? { ...prev, settings: next } : prev))}
            />
          </TabsContent>
        </Tabs>
      ) : null}
    </div>
  );
}
