"use client";

import * as React from "react";
import { Handshake, UserX } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ApiRequestError } from "@/lib/api/api-client";
import {
  createPartnerShareApi,
  fetchPartnerShares,
  revokePartnerShareApi,
  type PartnerShare,
} from "@/lib/api/stores";

export function SharedByYouCard({ workspaceId }: { workspaceId: string }) {
  const [shares, setShares] = React.useState<PartnerShare[]>([]);
  const [partnerEmail, setPartnerEmail] = React.useState("");
  const [permission, setPermission] = React.useState<"view_only" | "auto_sync">("view_only");
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    let ignore = false;
    fetchPartnerShares(workspaceId)
      .catch(() => [])
      .then((rows) => {
        if (!ignore) setShares(rows);
      });
    return () => {
      ignore = true;
    };
  }, [workspaceId]);

  async function handleAddShare(event: React.FormEvent) {
    event.preventDefault();
    if (!partnerEmail.trim() || saving) return;
    setSaving(true);
    try {
      const created = await createPartnerShareApi({ workspaceId, partnerEmail: partnerEmail.trim(), permission });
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
      setShares((prev) => prev.map((s) => (s.id === shareId ? { ...s, revoked_at: new Date().toISOString() } : s)));
      toast.success("Partner access revoked immediately");
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not revoke access.");
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Handshake className="size-4 text-muted-foreground" />
          Partner Store Sharing
        </CardTitle>
        <CardDescription className="text-xs">
          Share your catalog with another PakCommerce AI seller (reseller or partner boutique) and revoke access anytime.
        </CardDescription>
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
  );
}
