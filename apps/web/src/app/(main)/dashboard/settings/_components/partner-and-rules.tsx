"use client";

import * as React from "react";
import { FolderSync, Handshake, Plus, Trash2, UserX } from "lucide-react";
import type { Category, StoreSummary } from "@pakcommerce/shared";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ApiRequestError } from "@/lib/api/api-client";
import { fetchCategories } from "@/lib/api/categories";
import {
  createPartnerShareApi,
  deleteCategorySyncRule,
  fetchCategorySyncRules,
  fetchPartnerShares,
  revokePartnerShareApi,
  saveCategorySyncRule,
  type CategorySyncRule,
  type PartnerShare,
} from "@/lib/api/stores";

interface PartnerAndRulesProps {
  workspaceId: string;
  stores: StoreSummary[];
}

export function PartnerAndRulesCards({ workspaceId, stores }: PartnerAndRulesProps) {
  const [categories, setCategories] = React.useState<Category[]>([]);
  const [rules, setRules] = React.useState<CategorySyncRule[]>([]);
  const [shares, setShares] = React.useState<PartnerShare[]>([]);

  const [selectedCat, setSelectedCat] = React.useState("");
  const [selectedStore, setSelectedStore] = React.useState("");
  const [partnerEmail, setPartnerEmail] = React.useState("");
  const [permission, setPermission] = React.useState<"view_only" | "auto_sync">("view_only");
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    let ignore = false;
    Promise.all([
      fetchCategories(workspaceId).catch(() => []),
      fetchCategorySyncRules(workspaceId).catch(() => []),
      fetchPartnerShares(workspaceId).catch(() => []),
    ]).then(([cats, rls, shs]) => {
      if (ignore) return;
      setCategories(cats);
      setRules(rls);
      setShares(shs);
      if (cats[0]) setSelectedCat(cats[0].id);
      if (stores[0]) setSelectedStore(stores[0].id);
    });
    return () => {
      ignore = true;
    };
  }, [workspaceId, stores]);

  const catName = (id: string) => categories.find((c) => c.id === id)?.name ?? "Category";
  const storeName = (id: string) => stores.find((s) => s.id === id)?.name ?? "Store";

  async function handleAddRule() {
    if (!selectedCat || !selectedStore || saving) return;
    setSaving(true);
    try {
      const created = await saveCategorySyncRule({
        workspaceId,
        categoryId: selectedCat,
        storeId: selectedStore,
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

  async function handleAddShare(event: React.FormEvent) {
    event.preventDefault();
    if (!partnerEmail.trim() || saving) return;
    setSaving(true);
    try {
      const created = await createPartnerShareApi({
        workspaceId,
        partnerEmail: partnerEmail.trim(),
        permission,
      });
      setShares((prev) => [created, ...prev]);
      setPartnerEmail("");
      toast.success(`Catalog shared with ${created.partner_email}`);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not share catalog.");
    } finally {
      setSaving(false);
    }
  }

  async function handleRevoke(shareId: string) {
    try {
      await revokePartnerShareApi(workspaceId, shareId);
      setShares((prev) =>
        prev.map((s) => (s.id === shareId ? { ...s, revoked_at: new Date().toISOString() } : s)),
      );
      toast.success("Partner access revoked immediately");
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not revoke access.");
    }
  }

  return (
    <>
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm">
            <FolderSync className="size-4 text-muted-foreground" />
            Category Sync Rules
          </CardTitle>
          <CardDescription className="text-xs">
            Automatically sync every product in a category to a store. You can still toggle off any single product on its Product Detail page.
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
              <span className="text-xs text-muted-foreground">→</span>
              <select
                value={selectedStore}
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
            <p className="text-xs text-muted-foreground">
              Add a category and connect a store to create automatic category sync rules.
            </p>
          )}

          {rules.length > 0 ? (
            <div className="divide-y divide-border rounded-lg border">
              {rules.map((rule) => (
                <div key={rule.id} className="flex items-center justify-between px-3 py-2 text-xs">
                  <span>
                    Sync all <strong>{catName(rule.category_id)}</strong> →{" "}
                    <strong>{storeName(rule.store_id)}</strong>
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

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Handshake className="size-4 text-muted-foreground" />
            Partner Store Sharing
          </CardTitle>
          <CardDescription className="text-xs">
            Share your catalog with another PakCommerce AI seller (reseller or partner boutique) and revoke access anytime.
          </CardDescription>
          <CardAction />
        </CardHeader>
        <CardContent className="space-y-3">
          <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => void handleAddShare(e)}>
            <Input
              type="email"
              required
              value={partnerEmail}
              onChange={(e) => setPartnerEmail(e.target.value)}
              placeholder="partner@boutique.pk"
              className="h-8 max-w-xs text-xs"
            />
            <select
              value={permission}
              onChange={(e) => setPermission(e.target.value as "view_only" | "auto_sync")}
              className="h-8 rounded-md border bg-background px-2.5 text-xs"
            >
              <option value="view_only">View-Only</option>
              <option value="auto_sync">Auto-Sync</option>
            </select>
            <Button type="submit" size="sm" className="h-8 text-xs" disabled={saving}>
              Share
            </Button>
          </form>

          {shares.length > 0 ? (
            <div className="divide-y divide-border rounded-lg border">
              {shares.map((share) => (
                <div key={share.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{share.partner_email}</span>
                    <Badge variant="secondary" className="text-[10px]">
                      {share.permission === "auto_sync" ? "Auto-Sync" : "View-Only"}
                    </Badge>
                    {share.revoked_at ? (
                      <Badge variant="secondary" className="bg-destructive/10 text-[10px] text-destructive">
                        Revoked
                      </Badge>
                    ) : null}
                  </div>
                  {!share.revoked_at ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1 text-xs hover:border-destructive/40 hover:text-destructive"
                      onClick={() => void handleRevoke(share.id)}
                    >
                      <UserX className="size-3" />
                      Revoke
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </CardContent>
      </Card>
    </>
  );
}
