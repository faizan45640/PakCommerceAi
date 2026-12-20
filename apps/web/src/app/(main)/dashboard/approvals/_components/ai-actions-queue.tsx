"use client";

import * as React from "react";
import { AlertTriangle, CheckCircle2, History, Loader2, ShieldCheck } from "lucide-react";
import { APPROVAL_NOTE_MAX_LENGTH, APPROVAL_TTL_HOURS, type ApprovalRequest } from "@pakcommerce/shared/approvals";
import { toast } from "sonner";

import { EmptyState } from "@/components/dashboard/empty-state";
import { LoadingState } from "@/components/dashboard/loading-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ApiRequestError } from "@/lib/api/api-client";
import { decideApprovalRequest, fetchApprovalRequests } from "@/lib/api/approvals";
import { APPROVAL_HISTORY_STATUSES, approvalTitle, decisionFeedback } from "@/lib/approvals/approval-copy";
import { cn } from "@/lib/utils";

import { ApprovalDiffPreview, ApprovalRequestCard } from "./approval-request-card";

const PAGE_SIZE = 20;

type View = "waiting" | "history";

interface LoadedPage {
  /** Which load this page answers; a different key means it is stale. */
  key: string;
  view: View;
  items: ApprovalRequest[];
  total: number;
  nextCursor: string | null;
}

interface PendingDecision {
  request: ApprovalRequest;
  decision: "approve" | "reject";
}

interface AiActionsQueueProps {
  workspaceId: string;
  /** Bumped by the page's Refresh button. */
  refreshKey: number;
  /** How many requests are waiting, for the tab badge. */
  onWaitingCount: (count: number) => void;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiRequestError || error instanceof Error ? error.message : fallback;
}

/**
 * The AI approval queue (T-094): what Rafiq, the WhatsApp agent or automation
 * want to change, a before/after preview of each, and Approve / Reject.
 * History shows everything that was decided or expired.
 */
export function AiActionsQueue({ workspaceId, refreshKey, onWaitingCount }: AiActionsQueueProps) {
  const [view, setView] = React.useState<View>("waiting");
  const [reloadTick, setReloadTick] = React.useState(0);
  const [page, setPage] = React.useState<LoadedPage | null>(null);
  const [loadError, setLoadError] = React.useState<{ key: string; message: string } | null>(null);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [pending, setPending] = React.useState<PendingDecision | null>(null);
  const [note, setNote] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);

  const loadKey = `${workspaceId}:${view}:${refreshKey}:${reloadTick}`;
  const reload = React.useCallback(() => setReloadTick((tick) => tick + 1), []);

  React.useEffect(() => {
    let ignore = false;
    fetchApprovalRequests({
      workspaceId,
      statuses: view === "waiting" ? ["pending"] : APPROVAL_HISTORY_STATUSES,
      limit: PAGE_SIZE,
    })
      .then((result) => {
        if (ignore) return;
        setPage({ key: loadKey, view, items: result.items, total: result.meta.total, nextCursor: result.nextCursor });
        if (view === "waiting") onWaitingCount(result.meta.total);
      })
      .catch((error: unknown) => {
        if (!ignore) setLoadError({ key: loadKey, message: errorMessage(error, "Couldn't load AI requests.") });
      });
    return () => {
      ignore = true;
    };
  }, [workspaceId, view, loadKey, onWaitingCount]);

  const current = page?.view === view ? page : null;
  const failed = loadError?.key === loadKey ? loadError : null;
  const refreshing = current !== null && current.key !== loadKey && !failed;

  async function loadMore() {
    if (!current?.nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const result = await fetchApprovalRequests({
        workspaceId,
        statuses: view === "waiting" ? ["pending"] : APPROVAL_HISTORY_STATUSES,
        limit: PAGE_SIZE,
        cursor: current.nextCursor,
      });
      setPage((prev) =>
        prev && prev.key === current.key
          ? { ...prev, items: [...prev.items, ...result.items], nextCursor: result.nextCursor }
          : prev,
      );
    } catch (error: unknown) {
      toast.error(errorMessage(error, "Couldn't load more requests."));
    } finally {
      setLoadingMore(false);
    }
  }

  function openDecision(request: ApprovalRequest, decision: "approve" | "reject") {
    setNote("");
    setPending({ request, decision });
  }

  async function submitDecision() {
    if (!pending || submitting) return;
    setSubmitting(true);
    try {
      const result = await decideApprovalRequest({
        workspaceId,
        requestId: pending.request.id,
        decision: pending.decision,
        note,
      });
      const feedback = decisionFeedback(result);
      const show = feedback.tone === "error" ? toast.error : feedback.tone === "warning" ? toast.warning : toast.success;
      show(feedback.title, { description: feedback.description, duration: feedback.description ? 10_000 : 4_000 });
      setPending(null);
    } catch (error: unknown) {
      // 409: someone else decided it, or it ran out of time. Either way the list is stale.
      toast.error(errorMessage(error, "Couldn't save your decision."));
      setPending(null);
    } finally {
      setSubmitting(false);
      reload();
    }
  }

  return (
    <Card>
      <CardHeader className="gap-3 pb-3 sm:flex sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <CardTitle className="flex items-center gap-2 text-sm">
            <ShieldCheck className="size-4 text-emerald-600 dark:text-emerald-400" />
            AI requests
          </CardTitle>
          <CardDescription className="text-xs">
            Changes the AI wants to make. Nothing happens until you approve. Requests you don&apos;t answer expire after{" "}
            {APPROVAL_TTL_HOURS} hours.
          </CardDescription>
        </div>
        <div role="group" aria-label="Show" className="flex shrink-0 items-center gap-1">
          {(
            [
              { key: "waiting", label: "Waiting" },
              { key: "history", label: "History" },
            ] as const
          ).map((pill) => (
            <button
              key={pill.key}
              type="button"
              aria-pressed={view === pill.key}
              onClick={() => setView(pill.key)}
              className={cn(
                "rounded-full border px-2.5 py-1 font-medium text-[11px] transition-colors",
                view === pill.key
                  ? "border-foreground bg-foreground text-background"
                  : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </CardHeader>

      <CardContent className={cn("space-y-3", refreshing && "opacity-60 transition-opacity")}>
        {failed ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed py-10 text-center">
            <AlertTriangle className="size-5 text-destructive" />
            <p role="alert" className="max-w-sm text-destructive text-sm">
              {failed.message}
            </p>
            <Button size="sm" variant="outline" onClick={reload}>
              Try again
            </Button>
          </div>
        ) : !current ? (
          <LoadingState rows={3} />
        ) : current.items.length === 0 ? (
          view === "waiting" ? (
            <EmptyState
              icon={<CheckCircle2 className="size-5 text-emerald-600" />}
              title="Nothing is waiting for you"
              description="When Rafiq or the WhatsApp AI agent wants to change stock, a price, a product, an order or a courier booking, it asks here first."
              className="py-12"
            />
          ) : (
            <EmptyState
              icon={<History className="size-5" />}
              title="No decisions yet"
              description="Requests you approve or reject, and ones that expire, are listed here."
              className="py-12"
            />
          )
        ) : (
          <>
            {current.items.map((request) => (
              <ApprovalRequestCard
                key={request.id}
                request={request}
                busy={submitting && pending?.request.id === request.id}
                onDecide={view === "waiting" ? (decision) => openDecision(request, decision) : undefined}
              />
            ))}
            {current.nextCursor ? (
              <div className="flex justify-center pt-1">
                <Button size="sm" variant="outline" disabled={loadingMore} onClick={() => void loadMore()}>
                  {loadingMore ? <Loader2 className="size-3.5 animate-spin" /> : null}
                  Show more ({current.total - current.items.length} left)
                </Button>
              </div>
            ) : null}
          </>
        )}
      </CardContent>

      <Dialog open={pending !== null} onOpenChange={(open) => (!open && !submitting ? setPending(null) : undefined)}>
        {pending ? (
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>{pending.decision === "approve" ? "Approve this change?" : "Reject this change?"}</DialogTitle>
              <DialogDescription>{approvalTitle(pending.request.action)}</DialogDescription>
            </DialogHeader>

            {pending.decision === "approve" ? (
              <div className="space-y-2">
                <ApprovalDiffPreview request={pending.request} />
                <p className="text-muted-foreground text-xs">
                  Approving lets this change go ahead. If it can&apos;t be applied automatically, you&apos;ll be told
                  straight away and nothing is changed.
                </p>
              </div>
            ) : (
              <p className="text-muted-foreground text-xs">Nothing will be changed. The AI won&apos;t make this change.</p>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="approval-note" className="text-xs">
                Note for your records (optional)
              </Label>
              <Textarea
                id="approval-note"
                value={note}
                maxLength={APPROVAL_NOTE_MAX_LENGTH}
                onChange={(event) => setNote(event.target.value)}
                placeholder={pending.decision === "approve" ? "e.g. Checked with the customer" : "e.g. Price is too low"}
                className="min-h-16 text-sm"
              />
            </div>

            <DialogFooter>
              <Button variant="outline" disabled={submitting} onClick={() => setPending(null)}>
                Go back
              </Button>
              <Button
                disabled={submitting}
                onClick={() => void submitDecision()}
                className={cn(
                  pending.decision === "approve"
                    ? "bg-emerald-600 text-white hover:bg-emerald-700"
                    : "bg-destructive text-white hover:bg-destructive/90",
                )}
              >
                {submitting ? <Loader2 className="size-3.5 animate-spin" /> : null}
                {pending.decision === "approve" ? "Approve" : "Reject"}
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>
    </Card>
  );
}
