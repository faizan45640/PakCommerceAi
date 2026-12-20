"use client";

import * as React from "react";
import { AlertTriangle, CheckCircle2, ClipboardCheck, RefreshCw, ShieldCheck, Wallet, Zap } from "lucide-react";

import { LoadingState } from "@/components/dashboard/loading-state";
import { PageHeader } from "@/components/dashboard/page-header";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { fetchConversations, type ConversationListResult } from "@/lib/api/conversations";
import { fetchOrders, type OrderListResult } from "@/lib/api/orders";
import { fetchCurrentWorkspace } from "@/lib/api/products";
import { fetchSalesAgentSettings, type SalesAgentSettings } from "@/lib/api/sales-agent";
import { formatPkr } from "@/lib/currency";
import { cn } from "@/lib/utils";

import { AiActionsQueue } from "./ai-actions-queue";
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
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [tick, setTick] = React.useState(0);
  /** Waiting AI requests, reported by the queue once it loads. */
  const [aiWaiting, setAiWaiting] = React.useState<number | null>(null);

  const refresh = React.useCallback(() => setTick((value) => value + 1), []);

  React.useEffect(() => {
    let ignore = false;

    async function load() {
      if (data) setIsRefreshing(true);
      else setIsLoading(true);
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
        if (!ignore) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    }

    void load();
    return () => {
      ignore = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);

  const pendingValueMinor = React.useMemo(
    () => (data?.drafts.items ?? []).reduce((sum, order) => sum + order.total.amountMinor, 0),
    [data],
  );
  const aiDraftCount = React.useMemo(
    () => (data?.drafts.items ?? []).filter((order) => order.createdVia !== "manual").length,
    [data],
  );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Approvals"
        description="Approve or reject what the AI wants to change, review draft orders, and respond to AI handoffs."
        actions={
          <div className="flex items-center gap-2">
            <StatusBadge
              label={data?.settings.autoConfirmOrders ? "Auto-confirm on" : "Human-in-loop"}
              tone={data?.settings.autoConfirmOrders ? "info" : "warning"}
            />
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 text-xs"
              disabled={isLoading || isRefreshing}
              onClick={refresh}
            >
              <RefreshCw className={cn("size-3.5", (isLoading || isRefreshing) && "animate-spin")} />
              Refresh
            </Button>
          </div>
        }
      />

      {isLoading && !data ? (
        <LoadingState rows={4} />
      ) : error && !data ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <AlertTriangle className="size-6 text-destructive" />
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
            <Button size="sm" variant="outline" onClick={refresh}>
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : data ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Card className="py-4">
              <CardContent className="flex items-start justify-between gap-2 px-4 py-0">
                <div className="space-y-1">
                  <p className="font-medium text-muted-foreground text-xs">Drafts Waiting</p>
                  <p className="font-semibold text-2xl tabular-nums">{data.drafts.meta.total}</p>
                  <p className="text-muted-foreground text-[11px]">
                    {aiDraftCount} from AI · {Math.max(0, data.drafts.items.length - aiDraftCount)} manual
                  </p>
                </div>
                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
                  <ClipboardCheck className="size-4" />
                </div>
              </CardContent>
            </Card>

            <Card className="py-4">
              <CardContent className="flex items-start justify-between gap-2 px-4 py-0">
                <div className="space-y-1">
                  <p className="font-medium text-muted-foreground text-xs">Pending Value</p>
                  <p className="font-semibold text-2xl tabular-nums">{formatPkr(pendingValueMinor)}</p>
                  <p className="text-muted-foreground text-[11px]">Stock not reserved yet</p>
                </div>
                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  <Wallet className="size-4" />
                </div>
              </CardContent>
            </Card>

            <Card className="py-4">
              <CardContent className="flex items-start justify-between gap-2 px-4 py-0">
                <div className="space-y-1">
                  <p className="font-medium text-muted-foreground text-xs">Handoff Alerts</p>
                  <p className="font-semibold text-2xl tabular-nums">{data.handoffs.meta.total}</p>
                  <p className="text-muted-foreground text-[11px]">
                    {data.handoffs.meta.total === 0 ? "All chats handled" : "Waiting for your reply"}
                  </p>
                </div>
                <div
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-lg",
                    data.handoffs.meta.total > 0
                      ? "bg-rose-500/10 text-rose-600 dark:text-rose-400"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  <AlertTriangle className="size-4" />
                </div>
              </CardContent>
            </Card>

            <Card className="py-4">
              <CardContent className="flex items-start justify-between gap-2 px-4 py-0">
                <div className="space-y-1">
                  <p className="font-medium text-muted-foreground text-xs">Order Mode</p>
                  <p className="font-semibold text-base leading-8">
                    {data.settings.autoConfirmOrders ? "Auto-confirm" : "Manual review"}
                  </p>
                  <p className="text-muted-foreground text-[11px]">
                    {data.settings.aiEnabled ? "WhatsApp AI active" : "WhatsApp AI paused"}
                  </p>
                </div>
                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400">
                  {data.settings.autoConfirmOrders ? <Zap className="size-4" /> : <ShieldCheck className="size-4" />}
                </div>
              </CardContent>
            </Card>
          </div>

          <Tabs defaultValue="ai" className="flex flex-col gap-4">
            {/* One row that swipes sideways on a phone, without a scrollbar squeezing the bar. */}
            <TabsList className="max-w-full justify-start gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <TabsTrigger value="ai" className="gap-1.5">
                AI Requests
                {aiWaiting ? (
                  <Badge
                    variant="secondary"
                    className="h-4 min-w-4 rounded-full bg-amber-500/15 px-1 text-[10px] text-amber-700 tabular-nums dark:text-amber-300"
                  >
                    {aiWaiting}
                  </Badge>
                ) : null}
              </TabsTrigger>
              <TabsTrigger value="drafts" className="gap-1.5">
                Draft Orders
                {data.drafts.meta.total > 0 ? (
                  <Badge variant="secondary" className="h-4 min-w-4 rounded-full px-1 text-[10px] tabular-nums">
                    {data.drafts.meta.total}
                  </Badge>
                ) : (
                  <CheckCircle2 className="size-3 text-emerald-600" />
                )}
              </TabsTrigger>
              <TabsTrigger value="handoffs" className="gap-1.5">
                Handoff Alerts
                {data.handoffs.meta.total > 0 ? (
                  <Badge
                    variant="secondary"
                    className="h-4 min-w-4 rounded-full bg-rose-500/15 px-1 text-[10px] text-rose-700 tabular-nums dark:text-rose-300"
                  >
                    {data.handoffs.meta.total}
                  </Badge>
                ) : null}
              </TabsTrigger>
              <TabsTrigger value="rules">Auto-Approval Rules</TabsTrigger>
            </TabsList>

            <TabsContent value="ai" className="flex flex-col gap-4">
              <AiActionsQueue workspaceId={data.workspaceId} refreshKey={tick} onWaitingCount={setAiWaiting} />
            </TabsContent>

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
        </>
      ) : null}
    </div>
  );
}
