"use client";

import * as React from "react";
import { formatDistanceToNow } from "date-fns";
import { ArrowUpFromLine, ChevronDown, ListChecks, Plus, Trash2 } from "lucide-react";
import type { StoreSummary, SyncGroup } from "@pakcommerce/shared";
import { toast } from "sonner";

import { LoadError, loadErrorMessage } from "@/components/store-sync/load-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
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
import { ApiRequestError } from "@/lib/api/api-client";
import { fetchProductById, fetchProducts } from "@/lib/api/products";
import { createSyncGroup, deleteSyncGroup, fetchSyncGroups, pushSyncGroup } from "@/lib/api/stores";
import { stockSentMessage } from "@/lib/store-sync/sync-log-copy";
import { cn } from "@/lib/utils";

import { LevelTag } from "./level-tag";

interface VariantOption {
  id: string;
  label: string;
}

interface StockPushListsProps {
  workspaceId: string;
  stores: StoreSummary[];
}

function plural(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * Level 3: saved lists for re-sending stock by hand. Stock already goes out
 * automatically, so this is folded away unless the seller already has lists.
 */
export function StockPushListsCard({ workspaceId, stores }: StockPushListsProps) {
  const [groups, setGroups] = React.useState<SyncGroup[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const [expanded, setExpanded] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);

  const [name, setName] = React.useState("");
  const [selectedStores, setSelectedStores] = React.useState<string[]>([]);
  const [selectedVariants, setSelectedVariants] = React.useState<string[]>([]);
  const [variantOptions, setVariantOptions] = React.useState<VariantOption[]>([]);
  const [loadingVariants, setLoadingVariants] = React.useState(false);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    let ignore = false;
    fetchSyncGroups(workspaceId)
      .then((rows) => {
        if (ignore) return;
        setGroups(rows);
        setLoadError(null);
        if (rows.length > 0) setExpanded(true);
      })
      .catch((err: unknown) => {
        if (ignore) return;
        setLoadError(loadErrorMessage(err, "Couldn't load your stock lists."));
        setExpanded(true);
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [workspaceId, attempt]);

  const storeNames = (ids: string[]) =>
    ids.map((id) => stores.find((s) => s.id === id)?.name ?? "a disconnected store").join(", ");

  async function openDialog() {
    setDialogOpen(true);
    setSelectedStores(stores.map((s) => s.id));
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
            label: variant.title && variant.title !== "Default" ? `${product.title} — ${variant.title}` : product.title,
          });
        }
      }
      setVariantOptions(options);
    } catch {
      toast.error("Could not load your products.");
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
        // Stock already goes out automatically on every change; a list never
        // adds an automatic push of its own.
        pushOnOrderConfirm: false,
      });
      setGroups((prev) => [created, ...prev]);
      setDialogOpen(false);
      setName("");
      setSelectedVariants([]);
      toast.success(`"${created.name}" saved. Use "Send stock now" whenever you want to re-send it.`);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not save the list.");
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
          g.id === group.id ? { ...g, lastSyncedAt: new Date().toISOString(), lastSyncSummary: result.summary } : g,
        ),
      );
      const { text, tone } = stockSentMessage(result, storeNames(group.storeIds));
      toast[tone](`${group.name}: ${text}`);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not send stock.");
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
      toast.success(`Deleted "${group.name}". Automatic stock updates are not affected.`);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not delete the list.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Collapsible open={expanded} onOpenChange={setExpanded}>
      <Card>
        <CardHeader className="pb-3">
          <LevelTag level={3} label="Advanced" />
          <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 text-left">
            <CardTitle className="flex items-center gap-2 text-sm">
              <ListChecks className="size-4 text-muted-foreground" />
              Manual stock lists
              {groups.length > 0 ? <span className="font-normal text-muted-foreground">({groups.length})</span> : null}
            </CardTitle>
            <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", expanded && "rotate-180")} />
          </CollapsibleTrigger>
          <CardDescription className="text-xs leading-relaxed">
            You don&apos;t need these for everyday selling: stock already goes out by itself (Level 1). A list lets you
            re-send the current stock of chosen products to chosen stores in one click, for example after a full stock
            count or when a store was offline.
          </CardDescription>
        </CardHeader>

        <CollapsibleContent>
          <CardContent className="space-y-3">
            {loading ? (
              <div className="h-14 animate-pulse rounded-lg bg-muted" />
            ) : loadError ? (
              <LoadError
                message={loadError}
                onRetry={() => {
                  setLoading(true);
                  setAttempt((v) => v + 1);
                }}
              />
            ) : groups.length === 0 ? (
              <p className="text-muted-foreground text-xs">No lists yet.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {groups.map((group) => {
                  const busy = busyId === group.id;
                  return (
                    <li key={group.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                      <div className="min-w-0 space-y-0.5">
                        <p className="font-medium text-sm">{group.name}</p>
                        <p className="text-muted-foreground text-xs">
                          {plural(group.variantIds.length, "item")} → {storeNames(group.storeIds)}
                        </p>
                        <p className="text-muted-foreground text-[11px]">
                          {group.lastSyncedAt
                            ? `Last sent ${formatDistanceToNow(new Date(group.lastSyncedAt), { addSuffix: true })}${
                                group.lastSyncSummary ? ` · ${group.lastSyncSummary}` : ""
                              }`
                            : "Not sent yet"}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <Button size="sm" className="h-7 gap-1 text-xs" disabled={busy} onClick={() => void handlePush(group)}>
                          <ArrowUpFromLine className={cn("size-3", busy && "animate-pulse")} />
                          {busy ? "Sending…" : "Send stock now"}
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
                    </li>
                  );
                })}
              </ul>
            )}

            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1 text-xs"
              disabled={stores.length === 0}
              onClick={() => void openDialog()}
            >
              <Plus className="size-3" />
              New list
            </Button>
            {stores.length === 0 ? (
              <p className="text-muted-foreground text-[11px]">Connect a store first.</p>
            ) : null}
          </CardContent>
        </CollapsibleContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>New manual stock list</DialogTitle>
            <DialogDescription className="text-xs">
              Pick the products and stores. Nothing is sent until you press &quot;Send stock now&quot;.
            </DialogDescription>
          </DialogHeader>

          <form className="space-y-4" onSubmit={handleCreate}>
            <div className="space-y-1.5">
              <Label htmlFor="stock-list-name" className="text-xs">
                List name
              </Label>
              <Input
                id="stock-list-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Lawn suits"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Send to these stores</Label>
              <div className="flex flex-wrap gap-1.5">
                {stores.map((store) => {
                  const selected = selectedStores.includes(store.id);
                  return (
                    <button
                      key={store.id}
                      type="button"
                      aria-pressed={selected}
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
                <Label className="text-xs">Products ({selectedVariants.length} selected)</Label>
                {variantOptions.length > 0 ? (
                  <button
                    type="button"
                    className="text-[11px] text-muted-foreground hover:text-foreground hover:underline"
                    onClick={() =>
                      setSelectedVariants(
                        selectedVariants.length === variantOptions.length ? [] : variantOptions.map((v) => v.id),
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
                      No products yet. Import them from a store or add them on the Products page.
                    </p>
                  ) : (
                    variantOptions.map((opt) => (
                      <label
                        key={opt.id}
                        className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs hover:bg-muted/60"
                      >
                        <input
                          type="checkbox"
                          checked={selectedVariants.includes(opt.id)}
                          onChange={() => toggleId(selectedVariants, opt.id, setSelectedVariants)}
                        />
                        <span className="truncate">{opt.label}</span>
                      </label>
                    ))
                  )}
                </div>
              )}
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={saving || !name.trim() || selectedStores.length === 0 || selectedVariants.length === 0}
              >
                {saving ? "Saving…" : "Save list"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Collapsible>
  );
}
