"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Bot, ShieldCheck, Truck } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ApiRequestError } from "@/lib/api/api-client";
import { saveSalesAgentSettings, type SalesAgentSettings } from "@/lib/api/sales-agent";
import { formatPkr } from "@/lib/currency";

interface AutoApprovalRulesProps {
  workspaceId: string;
  settings: SalesAgentSettings;
  onSaved: (next: SalesAgentSettings) => void;
}

export function AutoApprovalRules({ workspaceId, settings, onSaved }: AutoApprovalRulesProps) {
  const [aiEnabled, setAiEnabled] = React.useState(settings.aiEnabled);
  const [autoConfirmOrders, setAutoConfirmOrders] = React.useState(settings.autoConfirmOrders);
  const [saving, setSaving] = React.useState(false);

  const dirty = aiEnabled !== settings.aiEnabled || autoConfirmOrders !== settings.autoConfirmOrders;

  async function handleSave() {
    if (!dirty || saving) return;
    setSaving(true);
    try {
      const next = await saveSalesAgentSettings({
        workspaceId,
        aiEnabled,
        policyText: settings.policyText,
        autoConfirmOrders,
        shippingFee: settings.shippingFee,
      });
      onSaved(next);
      toast.success("AI order rules saved");
    } catch (err: unknown) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not save rules.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <ShieldCheck className="size-4 text-emerald-600 dark:text-emerald-400" />
                  <Label htmlFor="approval-auto-confirm" className="cursor-pointer font-semibold text-sm">
                    Auto-confirm Orders
                  </Label>
                </CardTitle>
                <CardDescription className="text-xs">
                  {autoConfirmOrders
                    ? "Orders confirmed twice by the buyer are confirmed automatically and stock is deducted."
                    : "Human-in-loop mode (UC-06): buyer confirmations land in Draft Orders for your approval before stock is reserved."}
                </CardDescription>
              </div>
              <Switch
                id="approval-auto-confirm"
                checked={autoConfirmOrders}
                onCheckedChange={setAutoConfirmOrders}
                disabled={saving}
              />
            </div>
          </CardHeader>
          <CardContent className="pt-0">
            <Badge
              variant="secondary"
              className={
                autoConfirmOrders
                  ? "bg-amber-500/10 text-[10px] text-amber-700 dark:text-amber-300"
                  : "bg-emerald-500/10 text-[10px] text-emerald-700 dark:text-emerald-300"
              }
            >
              {autoConfirmOrders ? "Fast dispatch (skips manual review)" : "Recommended · Safer stock control"}
            </Badge>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Bot className="size-4 text-sky-600 dark:text-sky-400" />
                  <Label htmlFor="approval-ai-enabled" className="cursor-pointer font-semibold text-sm">
                    WhatsApp AI Replies
                  </Label>
                </CardTitle>
                <CardDescription className="text-xs">
                  New and reopened WhatsApp conversations are answered by the AI assistant. It hands over whenever unsure or when a buyer sounds upset.
                </CardDescription>
              </div>
              <Switch
                id="approval-ai-enabled"
                checked={aiEnabled}
                onCheckedChange={setAiEnabled}
                disabled={saving}
              />
            </div>
          </CardHeader>
          <CardContent className="pt-0">
            <Badge
              variant="secondary"
              className={
                aiEnabled
                  ? "bg-emerald-500/10 text-[10px] text-emerald-700 dark:text-emerald-300"
                  : "bg-muted text-[10px] text-muted-foreground"
              }
            >
              {aiEnabled ? "Active on incoming chats" : "Paused — manual replies only"}
            </Badge>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
          <div className="flex items-center gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <Truck className="size-4" />
            </div>
            <div>
              <p className="font-medium text-sm">Delivery Charge on AI Orders</p>
              <p className="text-muted-foreground text-xs">
                Flat rate: <span className="font-medium text-foreground">{formatPkr(settings.shippingFee.amountMinor)}</span>
              </p>
            </div>
          </div>

          <Button asChild size="sm" variant="outline" className="h-8 gap-1 text-xs">
            <Link href="/dashboard/conversations">
              Edit in Sales Agent
              <ArrowRight className="size-3.5" />
            </Link>
          </Button>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/30 px-4 py-3">
        <p className="text-muted-foreground text-xs">
          {dirty
            ? "You have unsaved rule changes."
            : "Per-order rules by value, city, or repeat buyer aren't available yet."}
        </p>
        <Button size="sm" className="h-8 text-xs" disabled={!dirty || saving} onClick={() => void handleSave()}>
          {saving ? "Saving…" : "Save Changes"}
        </Button>
      </div>
    </div>
  );
}
