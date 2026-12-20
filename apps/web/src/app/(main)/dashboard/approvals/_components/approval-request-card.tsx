"use client";

import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { ArrowRight, Bot, CheckCircle2, Clock, ExternalLink, MessageSquare, X } from "lucide-react";
import { approvalDiff, type ApprovalRequest } from "@pakcommerce/shared/approvals";

import { StatusBadge } from "@/components/dashboard/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  approvalRecordLink,
  approvalStatusLabel,
  approvalTitle,
  expiryLabel,
  reasonLabel,
  requesterLabel,
} from "@/lib/approvals/approval-copy";
import { cn } from "@/lib/utils";

/** What the request changes: one row per field, before → after. */
export function ApprovalDiffPreview({ request }: { request: ApprovalRequest }) {
  const lines = approvalDiff(request.action);
  const waiting = request.status === "pending";
  const afterLabel = waiting ? "If you approve" : "What the AI asked for";
  return (
    <div className="rounded-lg border">
      <div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] gap-3 border-b bg-muted/40 px-3 py-1.5 font-medium text-[11px] text-muted-foreground sm:grid">
        <span>What changes</span>
        <span>
          {waiting ? "Now" : "Before"} → {afterLabel}
        </span>
      </div>
      <ul className="divide-y">
        {lines.map((line) => (
          <li
            key={line.field}
            className="grid gap-1.5 px-3 py-2 text-xs sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] sm:items-center sm:gap-3"
          >
            <span className="text-muted-foreground">{line.field}</span>
            <span className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="sr-only">{waiting ? "Now" : "Before"}: </span>
              <span className="max-w-full wrap-break-word rounded bg-red-500/10 px-1.5 py-0.5 text-red-700 line-through decoration-red-700/40 dark:text-red-300">
                {line.before}
              </span>
              <ArrowRight aria-hidden className="size-3 shrink-0 text-muted-foreground" />
              <span className="sr-only">{afterLabel}: </span>
              <span className="max-w-full wrap-break-word rounded bg-green-500/10 px-1.5 py-0.5 font-medium text-green-700 dark:text-green-300">
                {line.after}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function aiReason(request: ApprovalRequest): string | null {
  return "reason" in request.action ? request.action.reason : null;
}

interface ApprovalRequestCardProps {
  request: ApprovalRequest;
  /** Shown on waiting requests only. */
  onDecide?: (decision: "approve" | "reject") => void;
  busy?: boolean;
}

export function ApprovalRequestCard({ request, onDecide, busy = false }: ApprovalRequestCardProps) {
  const waiting = request.status === "pending";
  const expiry = expiryLabel(request.expiresAt);
  const status = approvalStatusLabel(request.status);
  const record = approvalRecordLink(request.action);
  const reason = aiReason(request);
  const conversationId = request.action.kind === "order.confirm_ai_draft" ? request.action.conversationId : null;

  return (
    <article className="flex flex-col gap-3 rounded-xl border bg-card p-4 transition-colors hover:border-foreground/20">
      <header className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
            <Bot className="size-4" />
          </div>
          <div className="min-w-0 space-y-1">
            <h3 className="font-medium text-sm leading-snug">{approvalTitle(request.action)}</h3>
            <p className="text-muted-foreground text-xs">
              Asked by {requesterLabel(request.requestedBy)} ·{" "}
              {formatDistanceToNow(new Date(request.createdAt), { addSuffix: true })}
            </p>
          </div>
        </div>
        <div className="shrink-0 pl-12 sm:pl-0">
          {waiting ? (
            <Badge
              variant="outline"
              className={cn(
                "gap-1 border-transparent text-[11px]",
                expiry.urgent
                  ? "bg-red-500/10 text-red-700 dark:text-red-300"
                  : "bg-muted text-muted-foreground",
              )}
            >
              <Clock className="size-3" />
              {expiry.label}
            </Badge>
          ) : (
            <StatusBadge label={status.label} tone={status.tone} className="normal-case" />
          )}
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] text-muted-foreground">Why it needs you:</span>
        {request.reasons.map((item) => (
          <Badge key={item} variant="secondary" className="font-normal text-[11px]">
            {reasonLabel(item)}
          </Badge>
        ))}
      </div>

      <ApprovalDiffPreview request={request} />

      {reason ? (
        <p className="rounded-lg bg-muted/50 px-3 py-2 text-xs">
          <span className="text-muted-foreground">The AI says: </span>
          {reason}
        </p>
      ) : null}

      {!waiting ? <DecisionDetails request={request} recordLabel={record.label} /> : null}

      <footer className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <Link
            href={record.href}
            className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground hover:underline"
          >
            <ExternalLink className="size-3.5" />
            {record.label}
          </Link>
          {conversationId ? (
            <Link
              href={`/dashboard/conversations?c=${encodeURIComponent(conversationId)}`}
              className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground hover:underline"
            >
              <MessageSquare className="size-3.5" />
              Open WhatsApp chat
            </Link>
          ) : null}
        </div>

        {waiting && onDecide ? (
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="h-8 flex-1 gap-1 text-xs hover:border-destructive/40 hover:bg-destructive/5 hover:text-destructive sm:flex-none"
              disabled={busy}
              onClick={() => onDecide("reject")}
            >
              <X className="size-3.5" />
              Reject
            </Button>
            <Button
              size="sm"
              className="h-8 flex-1 gap-1 bg-emerald-600 text-white text-xs hover:bg-emerald-700 sm:flex-none"
              disabled={busy}
              onClick={() => onDecide("approve")}
            >
              <CheckCircle2 className="size-3.5" />
              Approve
            </Button>
          </div>
        ) : null}
      </footer>
    </article>
  );
}

/** History only: when it was decided, the seller's note, and what happened after. */
function DecisionDetails({ request, recordLabel }: { request: ApprovalRequest; recordLabel: string }) {
  const when = request.decidedAt ?? request.expiresAt;
  return (
    <div className="space-y-1.5 text-xs">
      <p className="text-muted-foreground">
        {request.status === "expired" ? "Expired" : "Decided"}{" "}
        {formatDistanceToNow(new Date(when), { addSuffix: true })}
      </p>
      {request.reviewerNote ? (
        <p>
          <span className="text-muted-foreground">Your note: </span>
          {request.reviewerNote}
        </p>
      ) : null}
      {request.status === "approved" ? (
        <p className="rounded-lg bg-blue-500/10 px-3 py-2 text-blue-800 dark:text-blue-200">
          This change isn&apos;t applied automatically yet, so nothing was changed. Use &ldquo;{recordLabel}&rdquo;
          below to make it by hand.
        </p>
      ) : null}
      {request.status === "failed" && request.failureReason ? (
        <p className="rounded-lg bg-red-500/10 px-3 py-2 text-red-800 dark:text-red-200">
          Couldn&apos;t apply it: {request.failureReason}
        </p>
      ) : null}
    </div>
  );
}
