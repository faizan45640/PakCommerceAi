"use client";

import * as React from "react";
import Link from "next/link";
import { Zap } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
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
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <Zap className="size-4 text-muted-foreground" />
          Auto-Approval Rules
        </CardTitle>
        <CardAction>
          <Button size="sm" className="h-7 text-xs" disabled={!dirty || saving} onClick={() => void handleSave()}>
            {saving ? "Saving…" : "Save Changes"}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <Label htmlFor="approval-auto-confirm" className="text-sm">
              Auto-confirm orders the buyer confirms twice
            </Label>
            <p className="text-muted-foreground text-xs">
              On: the AI confirms the order and stock is deducted. Off: you approve each AI order on this page before it is confirmed.
            </p>
          </div>
          <Switch
            id="approval-auto-confirm"
            checked={autoConfirmOrders}
            onCheckedChange={setAutoConfirmOrders}
            disabled={saving}
          />
        </div>

        <Separator />

        <div className="flex items-start justify-between gap-3">
          <div>
            <Label htmlFor="approval-ai-enabled" className="text-sm">
              AI replies on WhatsApp
            </Label>
            <p className="text-muted-foreground text-xs">
              New and reopened conversations are answered by the AI. It hands over to you when unsure.
            </p>
          </div>
          <Switch
            id="approval-ai-enabled"
            checked={aiEnabled}
            onCheckedChange={setAiEnabled}
            disabled={saving}
          />
        </div>

        <Separator />

        <div className="flex items-center justify-between gap-3 text-sm">
          <div>
            <div className="font-medium">Delivery charge on AI orders</div>
            <div className="text-muted-foreground text-xs">
              {formatPkr(settings.shippingFee.amountMinor)} —{' '}
              <Link href="/dashboard/conversations" className="underline underline-offset-2">
                edit in Sales Agent settings
              </Link>
            </div>
          </div>
        </div>

        <p className="text-muted-foreground text-xs">
          Per-order rules by value, city, or repeat customer aren&apos;t available yet. These two settings are the
          only approval controls stored by the API today.
        </p>
      </CardContent>
    </Card>
  );
}
