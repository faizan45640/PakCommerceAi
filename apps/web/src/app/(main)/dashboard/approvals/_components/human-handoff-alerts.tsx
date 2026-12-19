"use client";

import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { AlertTriangle, ArrowRight, ChevronRight } from "lucide-react";
import type { Conversation } from "@pakcommerce/shared/conversations";

import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/dashboard/empty-state";
import { StatusBadge } from "@/components/dashboard/status-badge";

function displayName(conversation: Conversation): string {
  return conversation.buyerName?.trim() || conversation.buyerPhone;
}

export function HumanHandoffAlerts({ conversations }: { conversations: Conversation[] }) {
  return (
    <Card className="border-destructive/20">
      <CardHeader className="border-b border-destructive/20 bg-destructive/5">
        <CardTitle className="flex items-center gap-2 text-sm">
          <AlertTriangle className="size-4 text-destructive" />
          Human Handoff Alerts
        </CardTitle>
        <CardAction>
          <Link href="/dashboard/conversations" className="flex items-center gap-1 text-muted-foreground text-xs">
            View Inbox <ArrowRight className="size-4" />
          </Link>
        </CardAction>
      </CardHeader>
      <CardContent>
        {conversations.length === 0 ? (
          <EmptyState
            title="No conversations need your attention"
            description="When the AI hands a WhatsApp conversation over to you, it appears here."
            className="border-0 py-10"
          />
        ) : (
          <div className="flex flex-col divide-y divide-border">
            {conversations.map((conversation) => (
              <div key={conversation.id} className="py-3 first:pt-0 last:pb-0">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-sm">{displayName(conversation)}</span>
                      <StatusBadge label="Human takeover" tone="info" />
                    </div>
                    <div className="mt-0.5 text-muted-foreground text-xs">{conversation.buyerPhone}</div>
                    <div className="mt-1 text-xs">
                      {conversation.handoffReason?.trim() || "The AI handed this conversation over to you."}
                    </div>
                    {conversation.lastMessagePreview ? (
                      <div className="mt-1 line-clamp-2 text-muted-foreground text-xs">
                        “{conversation.lastMessagePreview}”
                      </div>
                    ) : null}
                    {conversation.stateChangedAt ? (
                      <div className="mt-1 text-muted-foreground text-xs">
                        {formatDistanceToNow(new Date(conversation.stateChangedAt), { addSuffix: true })}
                      </div>
                    ) : null}
                  </div>
                  <Button asChild size="sm" className="h-7 shrink-0">
                    <Link href={`/dashboard/conversations?c=${encodeURIComponent(conversation.id)}`}>
                      Open thread
                      <ChevronRight className="size-3" />
                    </Link>
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
