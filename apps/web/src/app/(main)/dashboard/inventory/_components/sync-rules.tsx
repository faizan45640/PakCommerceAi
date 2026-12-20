"use client";

import * as React from "react";
import Link from "next/link";
import { FolderSync, Settings2 } from "lucide-react";
import type { Category, StoreSummary } from "@pakcommerce/shared";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/dashboard/empty-state";
import { fetchCategories } from "@/lib/api/categories";
import { fetchCategorySyncRules, type CategorySyncRule } from "@/lib/api/stores";

interface SyncRulesProps {
  workspaceId: string;
  stores: StoreSummary[];
}

export function SyncRules({ workspaceId, stores }: SyncRulesProps) {
  const [rules, setRules] = React.useState<CategorySyncRule[]>([]);
  const [categories, setCategories] = React.useState<Category[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let ignore = false;
    Promise.all([
      fetchCategorySyncRules(workspaceId),
      fetchCategories(workspaceId).catch(() => [] as Category[]),
    ])
      .then(([ruleRows, categoryRows]) => {
        if (ignore) return;
        setRules(ruleRows);
        setCategories(categoryRows);
      })
      .catch((err: unknown) => {
        if (!ignore) setError(err instanceof Error ? err.message : "Could not load sync rules.");
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [workspaceId]);

  const storeName = (id: string) => stores.find((store) => store.id === id)?.name ?? "Store";
  const categoryName = (id: string) =>
    categories.find((category) => category.id === id)?.name ?? `Category ${id.slice(0, 8)}`;

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <FolderSync className="size-4 text-muted-foreground" />
          Selective Sync Rules
        </CardTitle>
        <CardAction>
          <Button asChild size="sm" variant="ghost">
            <Link href="/dashboard/settings">
              <Settings2 className="size-4" />
              Manage
            </Link>
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {loading ? (
          <p className="text-muted-foreground text-sm">Loading category rules…</p>
        ) : error ? (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : rules.length === 0 ? (
          <EmptyState
            title="No category sync rules yet"
            description="Create a category rule in Settings to auto-publish new products to a connected store."
            className="border-0 py-10"
          />
        ) : (
          <ul className="divide-y text-sm">
            {rules.map((rule) => (
              <li key={rule.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate font-medium">{categoryName(rule.category_id)}</p>
                  <p className="text-muted-foreground truncate text-xs">
                    → {storeName(rule.store_id)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {rule.auto_publish ? <Badge variant="secondary">Auto-publish</Badge> : null}
                  <Badge variant={rule.is_active ? "default" : "outline"}>
                    {rule.is_active ? "Active" : "Paused"}
                  </Badge>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
