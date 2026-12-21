"use client";

import * as React from "react";
import { formatDistanceToNow } from "date-fns";
import { History, Send, UserX } from "lucide-react";
import type { Category } from "@pakcommerce/shared";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadError, loadErrorMessage } from "@/components/store-sync/load-error";
import { ApiRequestError } from "@/lib/api/api-client";
import { fetchCategories } from "@/lib/api/categories";
import {
  createPartnerShareApi,
  fetchPartnerAccessLog,
  fetchPartnerShares,
  revokePartnerShareApi,
  type PartnerAccessLogEntry,
  type PartnerShare,
} from "@/lib/api/stores";
import {
  PARTNER_PERMISSION_COPY,
  describePartnerAccess,
  shareScopeLabel,
  type PartnerPermission,
} from "@/lib/store-sync/partner-copy";
import { cn } from "@/lib/utils";

const PERMISSIONS: PartnerPermission[] = ["view_only", "auto_sync"];

/** Outgoing: who you share your catalog with, what they may do, and what they did. */
export function SharedByYouCard({ workspaceId }: { workspaceId: string }) {
  const [shares, setShares] = React.useState<PartnerShare[]>([]);
  const [log, setLog] = React.useState<PartnerAccessLogEntry[]>([]);
  const [categories, setCategories] = React.useState<Category[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);

  const [partnerEmail, setPartnerEmail] = React.useState("");
  const [permission, setPermission] = React.useState<PartnerPermission>("view_only");
  const [scope, setScope] = React.useState(""); // "" = whole catalog, else a category id
  const [saving, setSaving] = React.useState(false);
  const [revokeTarget, setRevokeTarget] = React.useState<PartnerShare | null>(null);
  const [revoking, setRevoking] = React.useState(false);

  React.useEffect(() => {
    let ignore = false;
    Promise.all([
      fetchPartnerShares(workspaceId),
      fetchPartnerAccessLog(workspaceId),
      // Categories only fill the "What to share" list; without them you can still share the whole catalog.
      fetchCategories(workspaceId).catch(() => [] as Category[]),
    ])
      .then(([shareRows, logRows, categoryRows]) => {
        if (ignore) return;
        setShares(shareRows);
        setLog(logRows);
        setCategories(categoryRows);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (!ignore) setLoadError(loadErrorMessage(err, "Couldn't load who you share with."));
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [workspaceId, attempt]);

  const categoryName = (id: string) => categories.find((c) => c.id === id)?.name;
  const active = shares.filter((share) => !share.revoked_at);
  const activeEmails = new Set(active.map((share) => share.partner_email));
  // Someone you stopped and then shared with again is listed once, under "People with access".
  const revoked = shares.filter((share) => share.revoked_at && !activeEmails.has(share.partner_email));

  async function handleShare(event: React.FormEvent) {
    event.preventDefault();
    if (!partnerEmail.trim() || saving) return;
    setSaving(true);
    try {
      const created = await createPartnerShareApi({
        workspaceId,
        partnerEmail: partnerEmail.trim(),
        permission,
        categoryId: scope || null,
      });
      setShares((prev) => [created, ...prev]);
      setPartnerEmail("");
      toast.success(
        `Shared with ${created.partner_email} (${PARTNER_PERMISSION_COPY[created.permission].label.toLowerCase()}). They'll see it under "Shared with you" when they sign in with that email.`,
      );
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not share your catalog.");
    } finally {
      setSaving(false);
    }
  }

  async function confirmRevoke() {
    if (!revokeTarget || revoking) return;
    setRevoking(true);
    try {
      await revokePartnerShareApi(workspaceId, revokeTarget.id);
      const now = new Date().toISOString();
      setShares((prev) => prev.map((s) => (s.id === revokeTarget.id ? { ...s, revoked_at: now } : s)));
      toast.success(`${revokeTarget.partner_email} no longer has access.`);
      setRevokeTarget(null);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not stop sharing.");
    } finally {
      setRevoking(false);
    }
  }

  return (
    <Card className="h-full">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Send className="size-4 text-muted-foreground" />
          Shared by you
        </CardTitle>
        <CardDescription className="text-xs">
          Let another PakCommerce seller (a reseller or partner boutique) see your products. You can stop sharing at any
          time.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-5">
        <form className="space-y-3" onSubmit={(e) => void handleShare(e)}>
          <div className="space-y-1.5">
            <Label htmlFor="partner-email" className="text-xs">
              Partner&apos;s email
            </Label>
            <Input
              id="partner-email"
              type="email"
              required
              value={partnerEmail}
              onChange={(e) => setPartnerEmail(e.target.value)}
              placeholder="partner@boutique.pk"
              className="h-8 text-xs"
            />
          </div>

          <fieldset className="space-y-1.5">
            <legend className="mb-1.5 font-medium text-xs">What they can do</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {PERMISSIONS.map((value) => (
                <label
                  key={value}
                  className={cn(
                    "flex cursor-pointer gap-2 rounded-lg border p-2.5 text-xs transition-colors",
                    permission === value ? "border-emerald-600 bg-emerald-500/5" : "hover:bg-muted/50",
                  )}
                >
                  <input
                    type="radio"
                    name="partner-permission"
                    value={value}
                    checked={permission === value}
                    onChange={() => setPermission(value)}
                    className="mt-0.5"
                  />
                  <span className="space-y-0.5">
                    <span className="block font-medium">{PARTNER_PERMISSION_COPY[value].label}</span>
                    <span className="block text-muted-foreground leading-relaxed">
                      {PARTNER_PERMISSION_COPY[value].description}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1.5">
              <Label htmlFor="partner-scope" className="text-xs">
                What to share
              </Label>
              <select
                id="partner-scope"
                value={scope}
                onChange={(e) => setScope(e.target.value)}
                className="h-8 max-w-full rounded-md border bg-background px-2.5 text-xs"
              >
                <option value="">Whole catalog</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    Only {c.name}
                  </option>
                ))}
              </select>
            </div>
            <Button type="submit" size="sm" className="h-8 text-xs" disabled={saving}>
              {saving ? "Sharing…" : "Share"}
            </Button>
          </div>
        </form>

        <section className="space-y-2">
          <h3 className="font-medium text-xs">People with access</h3>
          {loading ? (
            <div className="h-10 animate-pulse rounded-lg bg-muted" />
          ) : loadError ? (
            <LoadError
              message={loadError}
              onRetry={() => {
                setLoading(true);
                setAttempt((v) => v + 1);
              }}
            />
          ) : active.length === 0 ? (
            <p className="text-muted-foreground text-xs">You aren&apos;t sharing with anyone.</p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border">
              {active.map((share) => (
                <li key={share.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                  <div className="min-w-0 space-y-0.5">
                    <p className="truncate font-medium">{share.partner_email}</p>
                    <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
                      <Badge variant="secondary" className="text-[10px]">
                        {PARTNER_PERMISSION_COPY[share.permission].label}
                      </Badge>
                      <span>{shareScopeLabel(share, categoryName)}</span>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 text-xs hover:border-destructive/40 hover:text-destructive"
                    onClick={() => setRevokeTarget(share)}
                  >
                    <UserX className="size-3" />
                    Stop sharing
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {revoked.length > 0 ? (
            <p className="text-[11px] text-muted-foreground">
              Stopped earlier: {revoked.map((share) => share.partner_email).join(", ")}
            </p>
          ) : null}
        </section>

        <section className="space-y-2">
          <h3 className="flex items-center gap-1.5 font-medium text-xs">
            <History className="size-3.5 text-muted-foreground" />
            What partners did with your shares
          </h3>
          {loading || loadError ? null : log.length === 0 ? (
            <p className="text-muted-foreground text-xs">Nothing yet.</p>
          ) : (
            <ul className="divide-y text-xs">
              {log.slice(0, 8).map((entry) => (
                <li key={entry.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 py-2">
                  <span className="min-w-0 truncate">{describePartnerAccess(entry)}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {formatDistanceToNow(new Date(entry.created_at), { addSuffix: true })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </CardContent>

      <Dialog
        open={revokeTarget !== null}
        onOpenChange={(open) => {
          if (!open && !revoking) setRevokeTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          {revokeTarget ? (
            <>
              <DialogHeader>
                <DialogTitle>Stop sharing with {revokeTarget.partner_email}?</DialogTitle>
                <DialogDescription className="text-xs">This takes effect immediately.</DialogDescription>
              </DialogHeader>
              <ul className="list-disc space-y-1 pl-4 text-sm">
                <li>They can no longer see or copy your products.</li>
                <li>Products they already copied stay in their catalog, but stop getting your stock updates.</li>
              </ul>
              <DialogFooter>
                <Button variant="outline" size="sm" disabled={revoking} onClick={() => setRevokeTarget(null)}>
                  Cancel
                </Button>
                <Button variant="destructive" size="sm" disabled={revoking} onClick={() => void confirmRevoke()}>
                  {revoking ? "Stopping…" : "Stop sharing"}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
