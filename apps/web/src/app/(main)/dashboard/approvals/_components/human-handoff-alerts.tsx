"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronRight, Clock, Search } from "lucide-react";
import type { Conversation } from "@pakcommerce/shared/conversations";

import { EmptyState } from "@/components/dashboard/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

import { buyerDisplayName, formatPhone, relativeTime } from "../../conversations/_components/conversation-display";

function initials(label: string): string {
  const parts = label.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}

export function HumanHandoffAlerts({ conversations }: { conversations: Conversation[] }) {
  const [query, setQuery] = React.useState("");

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((conversation) => {
      const name = buyerDisplayName(conversation).toLowerCase();
      return (
        name.includes(q) ||
        conversation.buyerPhone.toLowerCase().includes(q) ||
        (conversation.handoffReason ?? "").toLowerCase().includes(q) ||
        (conversation.lastMessagePreview ?? "").toLowerCase().includes(q)
      );
    });
  }, [conversations, query]);

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-sm">
          <AlertTriangle className="size-4 text-rose-600 dark:text-rose-400" />
          Human Handoff Alerts
        </CardTitle>
        <CardDescription className="text-xs">
          Conversations paused from AI auto-reply so you can step in directly on WhatsApp.
        </CardDescription>
        <CardAction>
          <Link
            href="/dashboard/conversations"
            className="flex items-center gap-1 text-muted-foreground text-xs transition-colors hover:text-foreground"
          >
            Open Inbox <ArrowRight className="size-3.5" />
          </Link>
        </CardAction>
      </CardHeader>

      <CardContent className="space-y-4">
        {conversations.length === 0 ? (
          <EmptyState
            icon={<CheckCircle2 className="size-5 text-emerald-600" />}
            title="No conversations need your attention"
            description="When the AI hands a WhatsApp conversation over to you, it shows up here immediately."
            className="py-12"
          />
        ) : (
          <>
            <div className="relative max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search buyer, phone, or reason…"
                className="h-8 pl-8 text-xs"
              />
            </div>

            {filtered.length === 0 ? (
              <p className="rounded-lg border border-dashed py-8 text-center text-muted-foreground text-xs">
                No handoff alerts match your search.
              </p>
            ) : (
              <div className="flex flex-col gap-2.5">
                {filtered.map((conversation) => {
                  const name = buyerDisplayName(conversation);
                  const reason = conversation.handoffReason?.trim() || "AI handed this conversation over to you.";
                  const waited = relativeTime(conversation.stateChangedAt);
                  return (
                    <div
                      key={conversation.id}
                      className="flex flex-col gap-3 rounded-xl border bg-card p-3.5 transition-colors hover:border-foreground/20 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-rose-500/12 font-semibold text-rose-700 text-xs dark:text-rose-300">
                          {initials(name)}
                        </div>

                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-sm">{name}</span>
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {formatPhone(conversation.buyerPhone)}
                            </span>
                            <Badge
                              variant="secondary"
                              className="border-rose-500/30 bg-rose-500/10 text-[10px] text-rose-700 dark:text-rose-300"
                            >
                              {reason}
                            </Badge>
                          </div>

                          {conversation.lastMessagePreview ? (
                            <p className="line-clamp-2 max-w-2xl rounded-lg bg-muted/60 px-2.5 py-1.5 text-foreground/85 text-xs">
                              “{conversation.lastMessagePreview}”
                            </p>
                          ) : null}

                          {waited ? (
                            <div className="flex items-center gap-1 text-muted-foreground text-[11px]">
                              <Clock className="size-3" />
                              Handed over {waited}
                            </div>
                          ) : null}
                        </div>
                      </div>

                      <Button asChild size="sm" className="h-8 shrink-0 gap-1 text-xs">
                        <Link href={`/dashboard/conversations?c=${encodeURIComponent(conversation.id)}`}>
                          Open thread
                          <ChevronRight className="size-3.5" />
                        </Link>
                      </Button>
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
