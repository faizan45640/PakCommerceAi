"use client";

import * as React from "react";
import { formatDistanceToNow } from "date-fns";
import { ArrowUpDown, Layers, Plus, RefreshCw, Trash2 } from "lucide-react";
import type { StoreSummary, SyncGroup } from "@pakcommerce/shared";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Switch } from "@/components/ui/switch";
import { ApiRequestError } from "@/lib/api/api-client";
import { fetchProductById, fetchProducts } from "@/lib/api/products";
import { createSyncGroup, deleteSyncGroup, fetchSyncGroups, pushSyncGroup } from "@/lib/api/stores";
import { cn } from "@/lib/utils";

interface VariantOption {
  id: string;
  label: string;
}

interface SyncGroupsCardProps {
  workspaceId: string;
  stores: StoreSummary[];
}

export function SyncGroupsCard({ workspaceId, stores }: SyncGroupsCardProps) {
  const [groups, setGroups] = React.useState<SyncGroup[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState(false);

  const [name, setName] = React.useState("");
  const [selectedStores, setSelectedStores] = React.useState<string[]>([]);
  const [selectedVariants, setSelectedVariants] = React.useState<string[]>([]);
  const [pushOnConfirm, setPushOnConfirm] = React.useState(true);
  const [variantOptions, setVariantOptions] = React.useState<VariantOption[]>([]);
  const [loadingVariants, setLoadingVariants] = React.useState(false);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    let ignore = false;
    fetchSyncGroups(workspaceId)
      .then((rows) => {
        if (!ignore) setGroups(rows);
      })
      .catch(() => {})
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [workspaceId]);

  async function openDialog() {
    setOpen(true);
    setSelectedStores(stores.filter((s) => s.provider !== "mock").map((s) => s.id));
    if (variantOptions.length > 0) return;

    setLoadingVariants(true);
    try {
      const list = await fetchProducts({ workspaceId, limit: 30 });
      const details = await Promise.all(list.items.slice(0, 20).map((item) => fetchProductById(item.id)));
      const options: VariantOption[] = [];
      for (const product of details) {
        for (const variant of product.variants) {
          options.push({
            id: variant.id,
            label:
              variant.title && variant.title !== "Default"
                ? `${product.title} — ${variant.title}`
                : product.title,
          });
        }
      }
      setVariantOptions(options);
    } catch {
      toast.error("Could not load products for selection.");
    } finally {
      setLoadingVariants(false);
    }
  }

  function toggleId(list: string[], id: string, setter: (next: string[]) => void) {
    setter(list.includes(id) ? list.filter((item) => item !== id) : [...list, id]);
  }

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    if (saving || !name.trim() || selectedStores.length === 0 || selectedVariants.length === 0) return;
    setSaving(true);
    try {
      const created = await createSyncGroup({
        workspaceId,
        name: name.trim(),
        storeIds: selectedStores,
        variantIds: selectedVariants,
        pushOnOrderConfirm: pushOnConfirm,
      });
      setGroups((prev) => [created, ...prev]);
      setOpen(false);
      setName("");
      setSelectedVariants([]);
      toast.success(`Sync group "${created.name}" created`);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not create sync group.");
    } finally {
      setSaving(false);
    }
  }

  async function handlePush(group: SyncGroup) {
    if (busyId) return;
    setBusyId(group.id);
    try {
      const result = await pushSyncGroup(workspaceId, group.id);
      setGroups((prev) =>
        prev.map((g) =>
          g.id === group.id
            ? { ...g, lastSyncedAt: new Date().toISOString(), lastSyncSummary: result.summary }
            : g,
        ),
      );
      if (result.failed > 0) {
        toast.warning(result.summary);
      } else {
        toast.success(result.summary);
      }
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not push stock.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(group: SyncGroup) {
    if (busyId) return;
    setBusyId(group.id);
    try {
      await deleteSyncGroup(workspaceId, group.id);
      setGroups((prev) => prev.filter((g) => g.id !== group.id));
      toast.success(`Removed "${group.name}"`);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not delete sync group.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-sm">
          <ArrowUpDown className="size-4 text-muted-foreground" />
          Stock Sync Groups
        </CardTitle>
        <CardDescription className="text-xs">
          Choose which products keep stock in sync across your connected stores whenever an order is confirmed.
        </CardDescription>
        <CardAction>
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1 text-xs"
            disabled={stores.length === 0}
            onClick={() => void openDialog()}
          >
            <Plus className="size-3" />
            New Group
          </Button>
        </CardAction>
      </CardHeader>

      <CardContent>
        {loading ? (
          <div className="h-14 animate-pulse rounded-lg bg-muted" />
        ) : groups.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed py-6 text-center">
            <Layers className="size-5 text-muted-foreground/60" />
            <p className="font-medium text-xs">No stock sync groups yet</p>
            <p className="max-w-sm text-muted-foreground text-[11px]">
              Create a group to automatically update Shopify &amp; WooCommerce stock when you confirm orders here.
            </p>
          </div>
        ) : (
          <div className="flex flex-col divide-y divide-border">
            {groups.map((group) => {
              const busy = busyId === group.id;
              return (
                <div
                  key={group.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-sm">{group.name}</span>
                      {group.pushOnOrderConfirm ? (
                        <Badge
                          variant="secondary"
                          className="bg-emerald-500/10 text-[10px] text-emerald-700 dark:text-emerald-300"
                        >
                          Auto on order confirm
                        </Badge>
                      ) : null}
                    </div>
                    <p className="text-muted-foreground text-xs">
                      {group.variantIds.length} option{group.variantIds.length === 1 ? "" : "s"} ·{" "}
                      {group.storeIds.length} store{group.storeIds.length === 1 ? "" : "s"}
                      {group.lastSyncedAt
                        ? ` · Pushed ${formatDistanceToNow(new Date(group.lastSyncedAt), { addSuffix: true })}`
                        : ""}
                    </p>
                    {group.lastSyncSummary ? (
                      <p className="text-muted-foreground text-[11px]">{group.lastSyncSummary}</p>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      className="h-7 gap-1 text-xs"
                      disabled={busy}
                      onClick={() => void handlePush(group)}
                    >
                      <RefreshCw className={cn("size-3", busy && "animate-spin")} />
                      {busy ? "Pushing…" : "Push stock"}
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-7 text-muted-foreground hover:text-destructive"
                      aria-label={`Delete ${group.name}`}
                      disabled={busy}
                      onClick={() => void handleDelete(group)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Create Stock Sync Group</DialogTitle>
            <DialogDescription className="text-xs">
              Pick the stores and product options whose stock should match PakCommerce.
            </DialogDescription>
          </DialogHeader>

          <form className="space-y-4" onSubmit={handleCreate}>
            <div className="space-y-1.5">
              <Label htmlFor="sync-group-name" className="text-xs">Group name</Label>
              <Input
                id="sync-group-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Lawn Suits — All Stores"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Stores to update</Label>
              <div className="flex flex-wrap gap-1.5">
                {stores.map((store) => {
                  const selected = selectedStores.includes(store.id);
                  return (
                    <button
                      key={store.id}
                      type="button"
                      onClick={() => toggleId(selectedStores, store.id, setSelectedStores)}
                      className={cn(
                        "rounded-full border px-2.5 py-1 text-xs transition-colors",
                        selected
                          ? "border-emerald-600 bg-emerald-500/10 font-medium text-emerald-700 dark:text-emerald-300"
                          : "hover:bg-muted",
                      )}
                    >
                      {store.name}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs">Products / options ({selectedVariants.length} selected)</Label>
                {variantOptions.length > 0 ? (
                  <button
                    type="button"
                    className="text-[11px] text-muted-foreground hover:text-foreground hover:underline"
                    onClick={() =>
                      setSelectedVariants(
                        selectedVariants.length === variantOptions.length
                          ? []
                          : variantOptions.map((v) => v.id),
                      )
                    }
                  >
                    {selectedVariants.length === variantOptions.length ? "Clear all" : "Select all"}
                  </button>
                ) : null}
              </div>
              {loadingVariants ? (
                <div className="h-24 animate-pulse rounded-lg bg-muted" />
              ) : (
                <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border p-2">
                  {variantOptions.length === 0 ? (
                    <p className="py-4 text-center text-muted-foreground text-xs">
                      Sync a store first to see products here.
                    </p>
                  ) : (
                    variantOptions.map((opt) => {
                      const selected = selectedVariants.includes(opt.id);
                      return (
                        <label
                          key={opt.id}
                          className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs hover:bg-muted/60"
                        >
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={() => toggleId(selectedVariants, opt.id, setSelectedVariants)}
                          />
                          <span className="truncate">{opt.label}</span>
                        </label>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <Label htmlFor="push-on-confirm" className="text-xs">Auto-update on order confirm</Label>
                <p className="text-muted-foreground text-[11px]">
                  Automatically push new stock counts after you approve an order.
                </p>
              </div>
              <Switch
                id="push-on-confirm"
                checked={pushOnConfirm}
                onCheckedChange={setPushOnConfirm}
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={saving || !name.trim() || selectedStores.length === 0 || selectedVariants.length === 0}
              >
                {saving ? "Saving…" : "Save Group"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
