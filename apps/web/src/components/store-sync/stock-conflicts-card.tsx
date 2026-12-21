"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Scale } from "lucide-react";
import type { StockConflict } from "@pakcommerce/shared";
import { toast } from "sonner";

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
import { ApiRequestError } from "@/lib/api/api-client";
import { fetchStockConflicts, resolveStockConflictApi } from "@/lib/api/stores";
import { conflictCopy, type ConflictChoice } from "@/lib/store-sync/conflict-copy";
import { cn } from "@/lib/utils";

interface StockConflictsCardProps {
  workspaceId: string;
  /** Only this product's conflicts (product page). */
  productId?: string;
  /** Render nothing when there is no conflict, instead of an "all good" card. */
  hideWhenEmpty?: boolean;
  /** Called with the number of open conflicts after each load or resolve. */
  onCountChange?: (count: number) => void;
  /** Called after a conflict is resolved. `keep_store` changed PakCommerce's own stock. */
  onResolved?: (resolution: ConflictChoice["resolution"]) => void;
  className?: string;
}

interface PendingChoice {
  conflict: StockConflict;
  choice: ConflictChoice;
}

/**
 * Open stock conflicts with a clear, confirmed choice for each. Used on
 * Inventory, the Store Sync page and a product's page.
 */
export function StockConflictsCard({
  workspaceId,
  productId,
  hideWhenEmpty = false,
  onCountChange,
  onResolved,
  className,
}: StockConflictsCardProps) {
  const [conflicts, setConflicts] = React.useState<StockConflict[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const [pending, setPending] = React.useState<PendingChoice | null>(null);
  const [resolving, setResolving] = React.useState(false);

  const countChange = React.useRef(onCountChange);
  React.useEffect(() => {
    countChange.current = onCountChange;
  }, [onCountChange]);

  React.useEffect(() => {
    let ignore = false;
    fetchStockConflicts(workspaceId, productId)
      .then((rows) => {
        if (ignore) return;
        setConflicts(rows);
        setError(null);
        countChange.current?.(rows.length);
      })
      .catch((err: unknown) => {
        if (!ignore) setError(err instanceof Error ? err.message : "Could not check for stock conflicts.");
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [workspaceId, productId, attempt]);

  async function confirmChoice() {
    if (!pending || resolving) return;
    const { conflict, choice } = pending;
    setResolving(true);
    try {
      const result = await resolveStockConflictApi(workspaceId, conflict.linkId, choice.resolution);
      const next = conflicts.filter((c) => c.linkId !== conflict.linkId);
      setConflicts(next);
      countChange.current?.(next.length);
      setPending(null);
      toast.success(`${result.message} Stock updates to ${conflict.storeName} are back on.`);
      onResolved?.(choice.resolution);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not save your choice. Nothing was changed.");
    } finally {
      setResolving(false);
    }
  }

  if (hideWhenEmpty && !loading && !error && conflicts.length === 0) return null;
  if (hideWhenEmpty && loading) return null;

  return (
    <Card className={cn(conflicts.length > 0 && "border-amber-500/50", className)}>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-sm">
          {conflicts.length > 0 ? (
            <AlertTriangle className="size-4 text-amber-600" />
          ) : (
            <Scale className="size-4 text-muted-foreground" />
          )}
          Stock conflicts
          {conflicts.length > 0 ? (
            <span className="rounded-full bg-amber-500/15 px-1.5 text-[11px] text-amber-800 tabular-nums dark:text-amber-200">
              {conflicts.length}
            </span>
          ) : null}
        </CardTitle>
        <CardDescription className="text-xs leading-relaxed">
          These items changed in PakCommerce and in a store at the same time, so we stopped sending stock instead of
          guessing. Pick the right number and we&apos;ll send it.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="h-16 animate-pulse rounded-lg bg-muted" aria-busy="true" />
        ) : error ? (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <p role="alert" className="text-destructive">
              {error}
            </p>
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setAttempt((v) => v + 1)}>
              Try again
            </Button>
          </div>
        ) : conflicts.length === 0 ? (
          <p className="flex items-center gap-2 text-muted-foreground text-xs">
            <CheckCircle2 className="size-4 text-emerald-600" />
            No conflicts. PakCommerce and your stores agree.
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {conflicts.map((conflict) => {
              const copy = conflictCopy(conflict);
              return (
                <li key={conflict.linkId} className="space-y-2.5 rounded-lg border bg-background p-3">
                  <div className="min-w-0">
                    {productId ? (
                      <p className="truncate font-medium text-sm">{copy.itemName}</p>
                    ) : (
                      <Link
                        href={`/dashboard/products/${conflict.productId}`}
                        className="block truncate font-medium text-sm hover:underline"
                      >
                        {copy.itemName}
                      </Link>
                    )}
                    <p className="text-muted-foreground text-[11px]">{copy.pausedNote}</p>
                  </div>

                  <dl className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-md bg-muted/50 p-2">
                      <dt className="text-muted-foreground">PakCommerce</dt>
                      <dd className="font-semibold text-sm tabular-nums">{copy.pakcommerceCount}</dd>
                    </div>
                    <div className="rounded-md bg-muted/50 p-2">
                      <dt className="truncate text-muted-foreground">{conflict.storeName}</dt>
                      <dd className="font-semibold text-sm tabular-nums">{copy.storeCount}</dd>
                    </div>
                  </dl>

                  <div className="flex flex-wrap gap-1.5">
                    {copy.choices.map((choice, index) => (
                      <Button
                        key={choice.resolution}
                        size="sm"
                        variant={index === 0 ? "default" : "outline"}
                        className="h-7 text-xs"
                        onClick={() => setPending({ conflict, choice })}
                      >
                        {choice.label}
                      </Button>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>

      <Dialog open={pending !== null} onOpenChange={(open) => (!open && !resolving ? setPending(null) : undefined)}>
        <DialogContent className="sm:max-w-md">
          {pending ? (
            <>
              <DialogHeader>
                <DialogTitle>{pending.choice.confirmTitle}</DialogTitle>
                <DialogDescription className="text-xs">{conflictCopy(pending.conflict).itemName}</DialogDescription>
              </DialogHeader>
              <ul className="list-disc space-y-1 pl-4 text-sm">
                {pending.choice.confirmBody.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <DialogFooter>
                <Button variant="outline" size="sm" disabled={resolving} onClick={() => setPending(null)}>
                  Cancel
                </Button>
                <Button size="sm" disabled={resolving} onClick={() => void confirmChoice()}>
                  {resolving ? "Saving…" : pending.choice.confirmLabel}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
