"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { Product, StockMovementReason } from "@pakcommerce/shared";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ApiRequestError } from "@/lib/api/api-client";
import { adjustStockApi } from "@/lib/api/inventory";
import { fetchProductById } from "@/lib/api/products";

const REASONS: Array<{ value: StockMovementReason; label: string }> = [
  { value: "purchase", label: "Restock / purchase" },
  { value: "correction", label: "Correction / count" },
  { value: "manual_adjustment", label: "Manual adjustment" },
  { value: "damage_loss", label: "Damaged / lost" },
];

interface QuickStockDialogProps {
  workspaceId: string;
  productId: string | null;
  productTitle?: string;
  hasLinkedStores?: boolean;
  onClose: () => void;
  onSaved: () => void;
}

export function QuickStockDialog({
  workspaceId,
  productId,
  productTitle,
  hasLinkedStores = false,
  onClose,
  onSaved,
}: QuickStockDialogProps) {
  const [product, setProduct] = React.useState<Product | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [quantities, setQuantities] = React.useState<Record<string, string>>({});
  const [reason, setReason] = React.useState<StockMovementReason>("correction");
  const [note, setNote] = React.useState("");

  React.useEffect(() => {
    if (!productId) {
      setProduct(null);
      setQuantities({});
      setLoadError(null);
      setNote("");
      return;
    }

    let ignore = false;
    setLoading(true);
    setLoadError(null);

    fetchProductById(productId)
      .then((loaded) => {
        if (ignore) return;
        setProduct(loaded);
        const initial: Record<string, string> = {};
        for (const variant of loaded.variants) {
          initial[variant.id] = String(variant.inventory.quantityOnHand ?? 0);
        }
        setQuantities(initial);
      })
      .catch((err) => {
        if (!ignore) {
          setLoadError(
            err instanceof Error ? err.message : "Could not load product variants.",
          );
        }
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });

    return () => {
      ignore = true;
    };
  }, [productId]);

  const handleSave = async () => {
    if (!product) return;

    const updates: Array<{ variantId: string; target: number; title: string }> = [];
    for (const variant of product.variants) {
      const raw = (quantities[variant.id] ?? "").trim();
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed < 0) {
        toast.error(`Enter a whole number (0 or higher) for "${variant.title}".`);
        return;
      }
      if (parsed < variant.inventory.reservedQuantity) {
        toast.error(
          `"${variant.title}" has ${variant.inventory.reservedQuantity} reserved for open orders.`,
        );
        return;
      }
      const wasUntracked =
        !variant.inventory.trackInventory || variant.inventory.quantityOnHand === null;
      if (wasUntracked || parsed !== variant.inventory.quantityOnHand) {
        updates.push({ variantId: variant.id, target: parsed, title: variant.title });
      }
    }

    if (updates.length === 0) {
      toast.info("No stock quantities were changed.");
      onClose();
      return;
    }

    setSaving(true);
    try {
      const failed: string[] = [];
      let succeeded = 0;

      for (const update of updates) {
        try {
          await adjustStockApi({
            workspaceId,
            variantId: update.variantId,
            targetQuantityOnHand: update.target,
            reason,
            note: note.trim() || undefined,
          });
          succeeded += 1;
        } catch (err) {
          const message =
            err instanceof ApiRequestError
              ? err.message
              : err instanceof Error
                ? err.message
                : "Update failed";
          failed.push(`${update.title}: ${message}`);
        }
      }

      if (failed.length > 0) {
        toast.warning(
          `Updated ${succeeded} of ${updates.length}. ${failed[0]}`,
        );
      } else {
        toast.success(
          hasLinkedStores
            ? `Updated stock for ${succeeded} ${succeeded === 1 ? "variant" : "variants"} and sent changes to connected stores.`
            : `Updated stock for ${succeeded} ${succeeded === 1 ? "variant" : "variants"}.`,
        );
      }

      onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={productId !== null} onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Update stock</DialogTitle>
          <DialogDescription>
            {product?.title ?? productTitle ?? "Adjust on-hand quantities"}
            {hasLinkedStores
              ? " — changes automatically sync to connected stores."
              : ". Setting a count also turns on stock tracking."}
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-8 text-muted-foreground text-sm">
            <Loader2 className="mr-2 size-4 animate-spin" />
            Loading variants…
          </div>
        ) : loadError ? (
          <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-destructive text-sm">
            {loadError}
          </p>
        ) : product ? (
          <div className="space-y-4">
            <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
              {product.variants.map((variant) => {
                const untracked =
                  !variant.inventory.trackInventory ||
                  variant.inventory.quantityOnHand === null;
                return (
                  <div
                    key={variant.id}
                    className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-sm">{variant.title}</p>
                      <p className="text-muted-foreground text-xs">
                        {untracked
                          ? "Currently untracked"
                          : `On hand: ${variant.inventory.quantityOnHand}`}
                        {variant.inventory.reservedQuantity > 0
                          ? ` · ${variant.inventory.reservedQuantity} reserved`
                          : ""}
                        {variant.sku ? ` · ${variant.sku}` : ""}
                      </p>
                    </div>
                    <Input
                      type="number"
                      min={variant.inventory.reservedQuantity}
                      step={1}
                      aria-label={`Quantity for ${variant.title}`}
                      value={quantities[variant.id] ?? "0"}
                      onChange={(e) =>
                        setQuantities((prev) => ({
                          ...prev,
                          [variant.id]: e.target.value,
                        }))
                      }
                      className="w-24 text-right font-medium tabular-nums"
                    />
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="quick-stock-reason" className="text-xs">
                  Reason
                </Label>
                <Select
                  value={reason}
                  onValueChange={(value) => setReason(value as StockMovementReason)}
                >
                  <SelectTrigger id="quick-stock-reason" className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {REASONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="quick-stock-note" className="text-xs">
                  Note (optional)
                </Label>
                <Input
                  id="quick-stock-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. Received shipment"
                  className="h-9 text-xs"
                />
              </div>
            </div>
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void handleSave()} disabled={loading || saving || !product}>
            {saving ? (
              <>
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                Saving…
              </>
            ) : hasLinkedStores ? (
              "Save & sync"
            ) : (
              "Save stock"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
