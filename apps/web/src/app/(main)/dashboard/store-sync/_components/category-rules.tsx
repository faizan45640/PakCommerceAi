"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, FolderSync, Plus, Trash2 } from "lucide-react";
import type { Category, StoreSummary } from "@pakcommerce/shared";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { LoadError, loadErrorMessage } from "@/components/store-sync/load-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ApiRequestError } from "@/lib/api/api-client";
import { fetchCategories } from "@/lib/api/categories";
import {
  applyCategorySyncRuleApi,
  deleteCategorySyncRule,
  fetchCategorySyncRules,
  saveCategorySyncRule,
  type CategorySyncRule,
} from "@/lib/api/stores";

import { LevelTag } from "./level-tag";

interface CategoryRulesCardProps {
  workspaceId: string;
  stores: StoreSummary[];
}

const selectClass = "h-8 min-w-0 max-w-full rounded-md border bg-background px-2.5 text-xs";

/** Level 2: list new and edited products of a category on a store automatically. */
export function CategoryRulesCard({ workspaceId, stores }: CategoryRulesCardProps) {
  const [categories, setCategories] = React.useState<Category[]>([]);
  const [rules, setRules] = React.useState<CategorySyncRule[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const [selectedCat, setSelectedCat] = React.useState("");
  const [selectedStore, setSelectedStore] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [removingId, setRemovingId] = React.useState<string | null>(null);
  const [applyingId, setApplyingId] = React.useState<string | null>(null);

  React.useEffect(() => {
    let ignore = false;
    Promise.all([fetchCategories(workspaceId), fetchCategorySyncRules(workspaceId)])
      .then(([cats, rls]) => {
        if (ignore) return;
        setCategories(cats);
        setRules(rls);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (!ignore) setLoadError(loadErrorMessage(err, "Couldn't load your categories and rules."));
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [workspaceId, attempt]);

  // Default to the first option until the seller picks one.
  const categoryId = selectedCat || categories[0]?.id || "";
  const storeId = selectedStore || stores[0]?.id || "";

  const catName = (id: string) => categories.find((c) => c.id === id)?.name ?? "A removed category";
  const storeName = (id: string) => stores.find((s) => s.id === id)?.name ?? "a disconnected store";

  async function handleAddRule() {
    if (!categoryId || !storeId || saving) return;
    setSaving(true);
    try {
      const created = await saveCategorySyncRule({ workspaceId, categoryId, storeId, autoPublish: true });
      setRules((prev) => [created, ...prev.filter((r) => r.id !== created.id)]);
      toast.success(`From now on, new and edited ${catName(categoryId)} products will be listed on ${storeName(storeId)}.`);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not save the rule.");
    } finally {
      setSaving(false);
    }
  }

  async function handleApplyRule(rule: CategorySyncRule) {
    if (applyingId) return;
    setApplyingId(rule.id);
    try {
      const res = await applyCategorySyncRuleApi(workspaceId, rule.id);
      if (res.failed > 0) {
        toast.warning(
          `Posted ${res.published} (${res.alreadyListed} already listed). ${res.failed} failed${res.errors[0] ? `: ${res.errors[0]}` : "."}`,
        );
      } else if (res.totalMatched === 0) {
        toast.info(`No active products in ${catName(rule.category_id)} yet.`);
      } else if (res.published === 0) {
        toast.info(`All ${res.alreadyListed} product(s) are already listed on ${storeName(rule.store_id)}.`);
      } else {
        toast.success(`Posted ${res.published} existing product(s) to ${storeName(rule.store_id)}.`);
      }
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not apply rule to existing products.");
    } finally {
      setApplyingId(null);
    }
  }

  async function handleDeleteRule(rule: CategorySyncRule) {
    if (removingId) return;
    setRemovingId(rule.id);
    try {
      await deleteCategorySyncRule(workspaceId, rule.id);
      setRules((prev) => prev.filter((r) => r.id !== rule.id));
      toast.success(`Rule removed. Products already listed on ${storeName(rule.store_id)} stay listed.`);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not remove the rule.");
    } finally {
      setRemovingId(null);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <LevelTag level={2} label="Optional" />
        <CardTitle className="flex items-center gap-2 text-sm">
          <FolderSync className="size-4 text-muted-foreground" />
          Auto-list by category
        </CardTitle>
        <CardDescription className="text-xs leading-relaxed">
          When you add or edit a product in a category, we list it on the store you pick. From then on its stock
          updates by itself (Level 1). Products already on that store are left as they are.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {loading ? (
          <div className="h-9 animate-pulse rounded-md bg-muted" aria-busy="true" />
        ) : loadError ? (
          <LoadError
            message={loadError}
            onRetry={() => {
              setLoading(true);
              setAttempt((v) => v + 1);
            }}
          />
        ) : stores.length === 0 ? (
          <p className="text-muted-foreground text-xs">Connect a store first, then come back to add a rule.</p>
        ) : categories.length === 0 ? (
          <p className="text-muted-foreground text-xs">
            You don&apos;t have any categories yet.{" "}
            <Link href="/dashboard/products" className="font-medium text-foreground underline underline-offset-2">
              Add one on the Products page
            </Link>
            .
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted-foreground">When a product is in</span>
            <select
              aria-label="Category"
              value={categoryId}
              onChange={(e) => setSelectedCat(e.target.value)}
              className={selectClass}
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <span className="text-muted-foreground">list it on</span>
            <select
              aria-label="Store"
              value={storeId}
              onChange={(e) => setSelectedStore(e.target.value)}
              className={selectClass}
            >
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <Button size="sm" className="h-8 gap-1 text-xs" disabled={saving} onClick={() => void handleAddRule()}>
              <Plus className="size-3.5" />
              {saving ? "Saving…" : "Add rule"}
            </Button>
          </div>
        )}

        {!loading && !loadError && rules.length === 0 && stores.length > 0 && categories.length > 0 ? (
          <p className="text-muted-foreground text-xs">
            No rules yet. A new product is only listed on a store when you publish it from its product page.
          </p>
        ) : null}

        {rules.length > 0 ? (
          <ul className="divide-y divide-border rounded-lg border">
            {rules.map((rule) => (
              <li key={rule.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <strong className="truncate">{catName(rule.category_id)}</strong>
                  <ArrowRight className="size-3 shrink-0 text-muted-foreground" aria-label="listed on" />
                  <strong className="truncate">{storeName(rule.store_id)}</strong>
                  {!rule.is_active ? (
                    <Badge variant="outline" className="text-[10px]">
                      Paused
                    </Badge>
                  ) : null}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-[11px]"
                    disabled={applyingId === rule.id || removingId === rule.id}
                    onClick={() => void handleApplyRule(rule)}
                  >
                    {applyingId === rule.id ? "Posting…" : "Apply to existing"}
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7 shrink-0 text-muted-foreground hover:text-destructive"
                    aria-label={`Remove the rule for ${catName(rule.category_id)} on ${storeName(rule.store_id)}`}
                    disabled={removingId === rule.id || applyingId === rule.id}
                    onClick={() => void handleDeleteRule(rule)}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}
