"use client";

import * as React from "react";
import { FolderSync, Plus, Trash2 } from "lucide-react";
import type { Category, StoreSummary } from "@pakcommerce/shared";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ApiRequestError } from "@/lib/api/api-client";
import { fetchCategories } from "@/lib/api/categories";
import {
  deleteCategorySyncRule,
  fetchCategorySyncRules,
  saveCategorySyncRule,
  type CategorySyncRule,
} from "@/lib/api/stores";

interface CategoryRulesCardProps {
  workspaceId: string;
  stores: StoreSummary[];
}

export function CategoryRulesCard({ workspaceId, stores }: CategoryRulesCardProps) {
  const [categories, setCategories] = React.useState<Category[]>([]);
  const [rules, setRules] = React.useState<CategorySyncRule[]>([]);
  const [selectedCat, setSelectedCat] = React.useState("");
  const [selectedStore, setSelectedStore] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    let ignore = false;
    Promise.all([
      fetchCategories(workspaceId).catch(() => []),
      fetchCategorySyncRules(workspaceId).catch(() => []),
    ]).then(([cats, rls]) => {
      if (ignore) return;
      setCategories(cats);
      setRules(rls);
      if (cats[0]) setSelectedCat(cats[0].id);
    });
    return () => {
      ignore = true;
    };
  }, [workspaceId]);

  // Default to the first store until the seller picks one.
  const storeId = selectedStore || stores[0]?.id || "";

  const catName = (id: string) => categories.find((c) => c.id === id)?.name ?? "Category";
  const storeName = (id: string) => stores.find((s) => s.id === id)?.name ?? "Store";

  async function handleAddRule() {
    if (!selectedCat || !storeId || saving) return;
    setSaving(true);
    try {
      const created = await saveCategorySyncRule({
        workspaceId,
        categoryId: selectedCat,
        storeId,
        autoPublish: true,
      });
      setRules((prev) => [created, ...prev.filter((r) => r.id !== created.id)]);
      toast.success("Category sync rule saved");
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not save rule.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteRule(ruleId: string) {
    try {
      await deleteCategorySyncRule(workspaceId, ruleId);
      setRules((prev) => prev.filter((r) => r.id !== ruleId));
      toast.success("Category rule removed");
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not remove rule.");
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-sm">
          <FolderSync className="size-4 text-muted-foreground" />
          Category Sync Rules
        </CardTitle>
        <CardDescription className="text-xs">
          Automatically sync every product in a category to a store. You can still toggle off any single product on its
          Product Detail page.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {categories.length > 0 && stores.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedCat}
              onChange={(e) => setSelectedCat(e.target.value)}
              className="h-8 rounded-md border bg-background px-2.5 text-xs"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <span className="text-muted-foreground text-xs">→</span>
            <select
              value={storeId}
              onChange={(e) => setSelectedStore(e.target.value)}
              className="h-8 rounded-md border bg-background px-2.5 text-xs"
            >
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <Button size="sm" className="h-8 gap-1 text-xs" disabled={saving} onClick={() => void handleAddRule()}>
              <Plus className="size-3.5" />
              Add Rule
            </Button>
          </div>
        ) : (
          <p className="text-muted-foreground text-xs">
            Add a category and connect a store to create automatic category sync rules.
          </p>
        )}

        {rules.length > 0 ? (
          <div className="divide-y divide-border rounded-lg border">
            {rules.map((rule) => (
              <div key={rule.id} className="flex items-center justify-between px-3 py-2 text-xs">
                <span>
                  Sync all <strong>{catName(rule.category_id)}</strong> → <strong>{storeName(rule.store_id)}</strong>
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7 text-muted-foreground hover:text-destructive"
                  onClick={() => void handleDeleteRule(rule.id)}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
