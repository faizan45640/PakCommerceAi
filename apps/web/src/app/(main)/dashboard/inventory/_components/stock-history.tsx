"use client";

import { formatDistanceToNow } from "date-fns";
import { History } from "lucide-react";
import type { StockMovement, StockMovementReason } from "@pakcommerce/shared/inventory";

import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/dashboard/empty-state";
import { StatusBadge, type StatusTone } from "@/components/dashboard/status-badge";

const MAX_VISIBLE = 15;

const REASON_META: Record<StockMovementReason, { label: string; tone: StatusTone }> = {
  purchase: { label: "Purchase", tone: "info" },
  sale: { label: "Sale", tone: "success" },
  return: { label: "Return", tone: "warning" },
  manual_adjustment: { label: "Manual adjustment", tone: "neutral" },
  correction: { label: "Correction", tone: "neutral" },
  damage_loss: { label: "Damage / loss", tone: "danger" },
};

interface StockHistoryProps {
  movements: StockMovement[];
  total: number;
}

export function StockHistory({ movements, total }: StockHistoryProps) {
  const visible = movements.slice(0, MAX_VISIBLE);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <History className="size-4 text-muted-foreground" />
          Stock History
        </CardTitle>
        <CardAction className="text-muted-foreground text-xs">
          {total.toLocaleString()} movement{total === 1 ? "" : "s"}
        </CardAction>
      </CardHeader>
      <CardContent>
        {movements.length === 0 ? (
          <EmptyState
            title="No stock movements yet"
            description="Stock adjustments and confirmed order sales will appear here."
            className="py-10"
          />
        ) : (
          <div className="flex flex-col divide-y divide-border">
            {visible.map((movement) => {
              const meta = REASON_META[movement.reason];
              const positive = movement.quantityDelta > 0;
              return (
                <div
                  key={movement.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"
                >
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <div className="flex items-center gap-2">
                      <StatusBadge label={meta.label} tone={meta.tone} />
                      <span className="font-mono text-muted-foreground text-xs">
                        Variant {movement.variantId.slice(0, 8)}
                      </span>
                    </div>
                    {movement.note ? (
                      <span className="truncate text-muted-foreground text-xs">{movement.note}</span>
                    ) : null}
                    <span className="text-muted-foreground text-xs">
                      {formatDistanceToNow(new Date(movement.createdAt), { addSuffix: true })}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-sm">
                    <span className={positive ? "font-medium text-green-600" : "font-medium text-destructive"}>
                      {positive ? "+" : ""}
                      {movement.quantityDelta}
                    </span>
                    <span className="text-muted-foreground text-xs">
                      {movement.beforeQuantityOnHand} → {movement.afterQuantityOnHand}
                    </span>
                  </div>
                </div>
              );
            })}
            {total > visible.length ? (
              <p className="pt-3 text-muted-foreground text-xs">
                Showing the latest {visible.length} of {total.toLocaleString()} movements.
              </p>
            ) : null}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
