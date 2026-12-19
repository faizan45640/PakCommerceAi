"use client";

import * as React from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Clock,
  ExternalLink,
  MapPin,
  MessageSquare,
  Package,
  Search,
  X,
} from "lucide-react";
import type { OrderListItemWithAi } from "@/lib/api/orders";
import { toast } from "sonner";

import { EmptyState } from "@/components/dashboard/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ApiRequestError } from "@/lib/api/api-client";
import { transitionOrder } from "@/lib/api/orders";
import { formatPkr } from "@/lib/currency";
import { cn } from "@/lib/utils";

import { OrderChannelBadge, shortOrderId } from "../../orders/_components/order-badges";

interface DraftOrdersQueueProps {
  workspaceId: string;
  orders: OrderListItemWithAi[];
  total: number;
  onChanged: () => void;
}

type SourceFilter = "all" | "ai" | "manual";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}

export function DraftOrdersQueue({ workspaceId, orders, total, onChanged }: DraftOrdersQueueProps) {
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState("");
  const [sourceFilter, setSourceFilter] = React.useState<SourceFilter>("all");

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return orders.filter((order) => {
      if (sourceFilter === "ai" && order.createdVia === "manual") return false;
      if (sourceFilter === "manual" && order.createdVia !== "manual") return false;
      if (!q) return true;
      return (
        shortOrderId(order.id).toLowerCase().includes(q) ||
        order.customerName.toLowerCase().includes(q) ||
        order.customerCity.toLowerCase().includes(q)
      );
    });
  }, [orders, query, sourceFilter]);

  async function transition(orderId: string, toStatus: "confirmed" | "cancelled") {
    if (busyId) return;
    setBusyId(orderId);
    try {
      await transitionOrder(workspaceId, orderId, toStatus);
      toast.success(toStatus === "confirmed" ? "Order approved and confirmed" : "Draft order cancelled");
      onChanged();
    } catch (err: unknown) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not update the order.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Clock className="size-4 text-amber-600 dark:text-amber-400" />
          Draft Orders Queue
        </CardTitle>
        <CardDescription className="text-xs">
          Stock is only reserved once you click Approve. Review details before dispatching.
        </CardDescription>
        <CardAction>
          <Link
            href="/dashboard/orders"
            className="flex items-center gap-1 text-muted-foreground text-xs transition-colors hover:text-foreground"
          >
            All Orders <ArrowRight className="size-3.5" />
          </Link>
        </CardAction>
      </CardHeader>

      <CardContent className="space-y-4">
        {orders.length === 0 ? (
          <EmptyState
            icon={<CheckCircle2 className="size-5 text-emerald-600" />}
            title="All caught up — no draft orders waiting"
            description="New WhatsApp AI drafts and manual drafts will appear here for review before stock is deducted."
            className="py-12"
          />
        ) : (
          <>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative max-w-xs flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search ref, buyer, or city…"
                  className="h-8 pl-8 text-xs"
                />
              </div>

              <div className="flex items-center gap-1">
                {(
                  [
                    { key: "all", label: `All (${total})` },
                    { key: "ai", label: "Placed by AI" },
                    { key: "manual", label: "Manual" },
                  ] as const
                ).map((pill) => (
                  <button
                    key={pill.key}
                    type="button"
                    onClick={() => setSourceFilter(pill.key)}
                    className={cn(
                      "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                      sourceFilter === pill.key
                        ? "border-foreground bg-foreground text-background"
                        : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>
            </div>

            {filtered.length === 0 ? (
              <p className="rounded-lg border border-dashed py-8 text-center text-muted-foreground text-xs">
                No draft orders match your current filter.
              </p>
            ) : (
              <div className="flex flex-col gap-2.5">
                {filtered.map((order) => {
                  const busy = busyId === order.id;
                  const isAi = order.createdVia !== "manual";
                  return (
                    <div
                      key={order.id}
                      className="flex flex-col gap-3 rounded-xl border bg-card p-3.5 transition-colors hover:border-foreground/20 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <div
                          className={cn(
                            "flex size-9 shrink-0 items-center justify-center rounded-full font-semibold text-xs",
                            isAi
                              ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                              : "bg-muted text-muted-foreground",
                          )}
                        >
                          {initials(order.customerName)}
                        </div>

                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Link
                              href={`/dashboard/orders/${order.id}`}
                              className="font-mono font-semibold text-sm hover:underline"
                            >
                              {shortOrderId(order.id)}
                            </Link>
                            <OrderChannelBadge channel={order.channel} />
                            {isAi ? (
                              <Badge
                                variant="secondary"
                                className="gap-1 border-emerald-600/30 bg-emerald-500/10 text-[10px] text-emerald-700 dark:text-emerald-300"
                              >
                                <Bot className="size-3" />
                                Placed by AI
                              </Badge>
                            ) : null}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-muted-foreground text-xs">
                            <span className="font-medium text-foreground/90">{order.customerName}</span>
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="size-3" />
                              {order.customerCity}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Package className="size-3" />
                              {order.itemCount} item{order.itemCount === 1 ? "" : "s"}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Clock className="size-3" />
                              {formatDistanceToNow(new Date(order.createdAt), { addSuffix: true })}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
                        <div className="mr-1 text-left sm:text-right">
                          <div className="font-semibold text-sm tabular-nums">{formatPkr(order.total.amountMinor)}</div>
                          <div className="text-[10px] text-muted-foreground">COD total</div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            className="h-8 gap-1 bg-emerald-600 px-3 text-white text-xs hover:bg-emerald-700"
                            disabled={busy}
                            onClick={() => void transition(order.id, "confirmed")}
                          >
                            <CheckCircle2 className="size-3.5" />
                            {busy ? "Saving…" : "Approve"}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 gap-1 px-2.5 text-xs hover:border-destructive/40 hover:bg-destructive/5 hover:text-destructive"
                            disabled={busy}
                            onClick={() => void transition(order.id, "cancelled")}
                          >
                            <X className="size-3.5" />
                            Cancel
                          </Button>
                          {order.conversationId ? (
                            <Button asChild size="icon" variant="ghost" className="size-8" title="Open WhatsApp chat">
                              <Link href={`/dashboard/conversations?c=${encodeURIComponent(order.conversationId)}`}>
                                <MessageSquare className="size-3.5" />
                              </Link>
                            </Button>
                          ) : null}
                          <Button asChild size="icon" variant="ghost" className="size-8" title="Review full order">
                            <Link href={`/dashboard/orders/${order.id}`}>
                              <ExternalLink className="size-3.5" />
                            </Link>
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
