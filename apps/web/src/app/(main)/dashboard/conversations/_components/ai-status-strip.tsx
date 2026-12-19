"use client";

import * as React from "react";

import { AlertTriangle, Bot } from "lucide-react";
import type { AiActivity, Conversation } from "@pakcommerce/shared/conversations";

import { fetchAiActivity } from "@/lib/api/conversations";
import { cn } from "@/lib/utils";

import { AI_STATE_HEADLINES, handoffLine, lastAiActionLine } from "./ai-status-model";

/**
 * Slim contextual status bar right below the thread header.
 * Highlights handoffs in amber; stays quiet when AI is running normally.
 */
export function AiStatusStrip({
  workspaceId,
  conversation,
  refreshKey,
}: {
  workspaceId: string;
  conversation: Conversation;
  refreshKey: string;
}) {
  const [activity, setActivity] = React.useState<AiActivity | null>(null);
  const conversationId = conversation.id;

  React.useEffect(() => {
    let ignore = false;
    fetchAiActivity(workspaceId, conversationId)
      .then((result) => {
        if (!ignore) setActivity(result);
      })
      .catch(() => {
        // Informational; keep whatever was shown.
      });
    return () => {
      ignore = true;
    };
  }, [workspaceId, conversationId, refreshKey]);

  const handoff = handoffLine(conversation.state, conversation.handoffReason);
  const lastAction = activity ? lastAiActionLine(activity) : null;

  if (!handoff && !lastAction && conversation.state === "open") return null;

  const isAlert = Boolean(handoff) || conversation.state === "waiting_approval";

  return (
    <div
      aria-label="AI status"
      className={cn(
        "flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b px-4 py-1.5 text-xs",
        isAlert
          ? "bg-amber-500/10 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200"
          : "bg-muted/35 text-muted-foreground",
      )}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        {isAlert ? (
          <AlertTriangle className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
        ) : (
          <Bot className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
        )}
        <span className="truncate font-medium">
          {handoff ?? AI_STATE_HEADLINES[conversation.state]}
        </span>
      </span>
      {lastAction ? <span className="shrink-0 text-[11px] opacity-85">{lastAction}</span> : null}
    </div>
  );
}
