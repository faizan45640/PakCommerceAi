"use client";

import * as React from "react";
import { Bot, FileText, ShieldCheck, Truck } from "lucide-react";
import { MAX_POLICY_TEXT_LENGTH } from "@pakcommerce/shared/conversations";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ApiRequestError } from "@/lib/api/api-client";
import { fetchCurrentWorkspace } from "@/lib/api/products";
import { fetchSalesAgentSettings, saveSalesAgentSettings, type SalesAgentSettings } from "@/lib/api/sales-agent";

import { minorToRupeesInput, rupeesInputToMinor } from "./agent-settings-model";

const POLICY_PLACEHOLDER = `Delivery: Lahore 2-3 days, other cities 4-6 days. Charges Rs 200, free above Rs 5000.
Returns: 7 days if unused and in original packing.
Payment: Cash on delivery available; bank transfer and JazzCash accepted.`;

export function AgentSettings() {
  const [workspaceId, setWorkspaceId] = React.useState<string | null>(null);
  const [aiEnabled, setAiEnabled] = React.useState(false);
  const [policyText, setPolicyText] = React.useState("");
  const [autoConfirm, setAutoConfirm] = React.useState(true);
  const [shippingRs, setShippingRs] = React.useState("0");
  const [saved, setSaved] = React.useState({
    aiEnabled: false,
    policyText: "",
    autoConfirmOrders: true,
    shippingMinor: 0,
  });
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const workspace = await fetchCurrentWorkspace();
        const settings = await fetchSalesAgentSettings(workspace.id);
        if (cancelled) return;
        setWorkspaceId(workspace.id);
        applySaved(settings);
      } catch (error) {
        if (!cancelled) setLoadError(error instanceof ApiRequestError ? error.message : "Could not load settings.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function applySaved(settings: SalesAgentSettings) {
    setAiEnabled(settings.aiEnabled);
    setPolicyText(settings.policyText);
    setAutoConfirm(settings.autoConfirmOrders ?? true);
    setShippingRs(minorToRupeesInput(settings.shippingFee?.amountMinor ?? 0));
    setSaved({
      aiEnabled: settings.aiEnabled,
      policyText: settings.policyText,
      autoConfirmOrders: settings.autoConfirmOrders ?? true,
      shippingMinor: settings.shippingFee?.amountMinor ?? 0,
    });
  }

  const shippingMinor = rupeesInputToMinor(shippingRs);
  const dirty =
    aiEnabled !== saved.aiEnabled ||
    policyText.trim() !== saved.policyText.trim() ||
    autoConfirm !== saved.autoConfirmOrders ||
    (shippingMinor !== null && shippingMinor !== saved.shippingMinor);
  const canSave = !!workspaceId && dirty && shippingMinor !== null && !saving && !loading;

  async function save() {
    if (!workspaceId || shippingMinor === null) return;
    setSaving(true);
    try {
      const next = await saveSalesAgentSettings({
        workspaceId,
        aiEnabled,
        policyText,
        autoConfirmOrders: autoConfirm,
        shippingFee: { amountMinor: shippingMinor, currency: "PKR" },
      });
      applySaved(next);
      toast.success("Agent settings saved");
    } catch (error) {
      toast.error(error instanceof ApiRequestError ? error.message : "Could not save settings.");
    } finally {
      setSaving(false);
    }
  }

  const policyPct = Math.min(100, Math.round((policyText.length / MAX_POLICY_TEXT_LENGTH) * 100));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold text-base">Agent Configuration</h2>
          <p className="text-muted-foreground text-xs">
            Control when the WhatsApp Sales Agent replies, how orders are confirmed, and which policies it may quote.
          </p>
        </div>
        <Button size="sm" disabled={!canSave} onClick={save}>
          {saving ? "Saving…" : dirty ? "Save changes" : "Saved"}
        </Button>
      </div>

      {loadError ? (
        <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-destructive text-xs">
          {loadError}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left column: Automation & Shipping */}
        <div className="flex flex-col gap-4 lg:col-span-5">
          <Card className="shadow-xs">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Bot className="size-4 text-emerald-600" />
                Automation
              </CardTitle>
              <CardDescription className="text-xs">Choose how hands-off the agent should be.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-start justify-between gap-4 rounded-lg border bg-muted/20 p-3">
                <div className="space-y-0.5">
                  <Label htmlFor="ai-replies" className="text-sm">
                    AI replies
                  </Label>
                  <p className="text-muted-foreground text-xs">
                    New and reopened chats start in AI mode. It hands off when unsure or asked for a human.
                  </p>
                </div>
                <Switch
                  id="ai-replies"
                  checked={aiEnabled}
                  onCheckedChange={setAiEnabled}
                  disabled={loading || !!loadError}
                />
              </div>

              <div className="flex items-start justify-between gap-4 rounded-lg border bg-muted/20 p-3">
                <div className="space-y-0.5">
                  <Label htmlFor="auto-confirm" className="flex items-center gap-1.5 text-sm">
                    <ShieldCheck className="size-3.5 text-muted-foreground" />
                    Auto-confirm orders
                  </Label>
                  <p className="text-muted-foreground text-xs">
                    On: confirms after the buyer&apos;s second &quot;yes&quot; and deducts stock. Off: waits for your approval.
                  </p>
                </div>
                <Switch
                  id="auto-confirm"
                  checked={autoConfirm}
                  onCheckedChange={setAutoConfirm}
                  disabled={loading || !!loadError}
                />
              </div>
            </CardContent>
          </Card>

          <Card className="shadow-xs">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Truck className="size-4 text-muted-foreground" />
                Flat delivery fee
              </CardTitle>
              <CardDescription className="text-xs">
                Added automatically to every order drafted by the WhatsApp agent.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <Label htmlFor="delivery-charge" className="sr-only">
                Delivery charge (Rs)
              </Label>
              <div className="relative">
                <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 font-medium text-muted-foreground text-xs">
                  Rs
                </span>
                <Input
                  id="delivery-charge"
                  type="number"
                  min={0}
                  step="any"
                  inputMode="decimal"
                  className="pl-9"
                  value={shippingRs}
                  onChange={(event) => setShippingRs(event.target.value)}
                  aria-invalid={shippingMinor === null}
                  disabled={loading || !!loadError}
                />
              </div>
              {shippingMinor === null ? (
                <p className="text-destructive text-xs">Enter an amount of 0 or more.</p>
              ) : null}
            </CardContent>
          </Card>
        </div>

        {/* Right column: Store policy */}
        <Card className="flex flex-col shadow-xs lg:col-span-7">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <FileText className="size-4 text-muted-foreground" />
                  Store policy
                </CardTitle>
                <CardDescription className="mt-1 text-xs">
                  Delivery times, returns, payment, and COD rules. The agent only quotes this text — anything not covered hands off to you.
                </CardDescription>
              </div>
              {!policyText.trim() ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  disabled={loading || !!loadError}
                  onClick={() => setPolicyText(POLICY_PLACEHOLDER)}
                >
                  Use template
                </Button>
              ) : null}
            </div>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col gap-2">
            <Label htmlFor="store-policy" className="sr-only">
              Store policy
            </Label>
            <Textarea
              id="store-policy"
              rows={10}
              className="flex-1 resize-none text-sm leading-relaxed"
              maxLength={MAX_POLICY_TEXT_LENGTH}
              placeholder={POLICY_PLACEHOLDER}
              value={policyText}
              onChange={(event) => setPolicyText(event.target.value)}
              disabled={loading || !!loadError}
            />
            <div className="flex items-center gap-3 pt-1">
              <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all"
                  style={{ width: `${policyPct}%` }}
                />
              </div>
              <span className="shrink-0 text-muted-foreground text-[11px]">
                {policyText.length} / {MAX_POLICY_TEXT_LENGTH}
              </span>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
