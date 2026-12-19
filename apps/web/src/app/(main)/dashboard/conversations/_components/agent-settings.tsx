"use client";

import * as React from "react";
import { Bot, Code2, CreditCard, FileText, RotateCcw, ShieldCheck, SlidersHorizontal, Truck } from "lucide-react";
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
import { cn } from "@/lib/utils";

import { minorToRupeesInput, rupeesInputToMinor } from "./agent-settings-model";
import {
  DEFAULT_POLICY_BUILDER,
  PAYMENT_METHOD_OPTIONS,
  compilePolicyText,
  parsePolicyText,
  type PolicyBuilderValues,
  type PolicyPaymentMethod,
} from "./policy-builder-model";

export function AgentSettings() {
  const [workspaceId, setWorkspaceId] = React.useState<string | null>(null);
  const [aiEnabled, setAiEnabled] = React.useState(false);
  const [autoConfirm, setAutoConfirm] = React.useState(false);
  const [shippingRs, setShippingRs] = React.useState("0");

  const [policyMode, setPolicyMode] = React.useState<"builder" | "raw">("builder");
  const [builder, setBuilder] = React.useState<PolicyBuilderValues>(DEFAULT_POLICY_BUILDER);
  const [rawPolicyText, setRawPolicyText] = React.useState("");

  const [saved, setSaved] = React.useState({
    aiEnabled: false,
    policyText: "",
    autoConfirmOrders: false,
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
    const nextShipping = minorToRupeesInput(settings.shippingFee?.amountMinor ?? 0);
    setAiEnabled(settings.aiEnabled);
    setAutoConfirm(settings.autoConfirmOrders ?? false);
    setShippingRs(nextShipping);

    const parsed = parsePolicyText(settings.policyText);
    if (parsed) {
      setBuilder(parsed);
      setRawPolicyText(settings.policyText);
      setPolicyMode("builder");
    } else {
      setRawPolicyText(settings.policyText);
      setPolicyMode("raw");
    }

    setSaved({
      aiEnabled: settings.aiEnabled,
      policyText: settings.policyText,
      autoConfirmOrders: settings.autoConfirmOrders ?? false,
      shippingMinor: settings.shippingFee?.amountMinor ?? 0,
    });
  }

  function updateBuilder<K extends keyof PolicyBuilderValues>(key: K, value: PolicyBuilderValues[K]) {
    setBuilder((prev) => ({ ...prev, [key]: value }));
  }

  function togglePaymentMethod(id: PolicyPaymentMethod) {
    setBuilder((prev) => ({
      ...prev,
      paymentMethods: prev.paymentMethods.includes(id)
        ? prev.paymentMethods.filter((m) => m !== id)
        : [...prev.paymentMethods, id],
    }));
  }

  function switchMode(next: "builder" | "raw") {
    if (next === policyMode) return;
    if (next === "raw") {
      setRawPolicyText(compilePolicyText(builder, shippingRs));
      setPolicyMode("raw");
      return;
    }
    const parsed = parsePolicyText(rawPolicyText);
    if (!parsed) {
      toast.info("Your custom text can't be mapped to fields automatically — keep editing in Raw mode or clear it to use the builder.");
      return;
    }
    setBuilder(parsed);
    setPolicyMode("builder");
  }

  const compiledPolicy = policyMode === "builder" ? compilePolicyText(builder, shippingRs) : rawPolicyText;
  const tooLong = compiledPolicy.length > MAX_POLICY_TEXT_LENGTH;
  const shippingMinor = rupeesInputToMinor(shippingRs);

  const dirty =
    aiEnabled !== saved.aiEnabled ||
    compiledPolicy.trim() !== saved.policyText.trim() ||
    autoConfirm !== saved.autoConfirmOrders ||
    (shippingMinor !== null && shippingMinor !== saved.shippingMinor);
  const canSave = !!workspaceId && dirty && shippingMinor !== null && !tooLong && !saving && !loading;

  async function save() {
    if (!workspaceId || shippingMinor === null || tooLong) return;
    setSaving(true);
    try {
      const next = await saveSalesAgentSettings({
        workspaceId,
        aiEnabled,
        policyText: compiledPolicy,
        autoConfirmOrders: autoConfirm,
        shippingFee: { amountMinor: shippingMinor, currency: "PKR" },
      });
      applySaved(next);
      toast.success("Agent settings & store policy saved");
    } catch (error) {
      toast.error(error instanceof ApiRequestError ? error.message : "Could not save settings.");
    } finally {
      setSaving(false);
    }
  }

  const policyPct = Math.min(100, Math.round((compiledPolicy.length / MAX_POLICY_TEXT_LENGTH) * 100));
  const controlsDisabled = loading || !!loadError;

  return (
    <div className="flex flex-col gap-4 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold text-base">Agent Configuration & Store Policy</h2>
          <p className="text-muted-foreground text-xs">
            Fill out the simple fields below — we generate a clear policy that the WhatsApp agent quotes word-for-word.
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

      {/* Top row: Automation + Delivery Fee */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="shadow-xs lg:col-span-8">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Bot className="size-4 text-emerald-600" />
              Automation
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex items-start justify-between gap-3 rounded-lg border bg-muted/20 p-3">
              <div className="space-y-0.5">
                <Label htmlFor="ai-replies" className="text-sm">
                  AI replies
                </Label>
                <p className="text-muted-foreground text-xs">
                  New & reopened chats start in AI mode.
                </p>
              </div>
              <Switch
                id="ai-replies"
                checked={aiEnabled}
                onCheckedChange={setAiEnabled}
                disabled={controlsDisabled}
              />
            </div>

            <div className="flex items-start justify-between gap-3 rounded-lg border bg-muted/20 p-3">
              <div className="space-y-0.5">
                <Label htmlFor="auto-confirm" className="flex items-center gap-1.5 text-sm">
                  <ShieldCheck className="size-3.5 text-muted-foreground" />
                  Auto-confirm orders
                </Label>
                <p className="text-muted-foreground text-xs">
                  Default off: queues orders for your approval before stock is deducted.
                </p>
              </div>
              <Switch
                id="auto-confirm"
                checked={autoConfirm}
                onCheckedChange={setAutoConfirm}
                disabled={controlsDisabled}
              />
            </div>
          </CardContent>
        </Card>

        <Card className="shadow-xs lg:col-span-4">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Truck className="size-4 text-muted-foreground" />
              Standard delivery fee
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5">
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
                disabled={controlsDisabled}
              />
            </div>
            {shippingMinor === null ? (
              <p className="text-destructive text-xs">Enter 0 or more.</p>
            ) : (
              <p className="text-muted-foreground text-[11px]">Added to every AI-drafted order.</p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Store Policy Builder */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex items-center gap-2">
          <FileText className="size-4 text-emerald-600" />
          <h3 className="font-semibold text-sm">Store Policy</h3>
          {!saved.policyText.trim() ? (
            <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-medium text-[10px] text-amber-700 dark:text-amber-300">
              Not saved yet
            </span>
          ) : null}
        </div>
        <div className="inline-flex rounded-lg border bg-muted/50 p-0.5">
          <button
            type="button"
            onClick={() => switchMode("builder")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium text-xs transition-colors",
              policyMode === "builder" ? "bg-background text-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <SlidersHorizontal className="size-3" />
            Guided
          </button>
          <button
            type="button"
            onClick={() => switchMode("raw")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium text-xs transition-colors",
              policyMode === "raw" ? "bg-background text-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Code2 className="size-3" />
            Raw text
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="flex flex-col gap-4 lg:col-span-7">
          {policyMode === "builder" ? (
            <>
              {/* Delivery */}
              <Card className="shadow-xs">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <Truck className="size-4 text-muted-foreground" />
                    Delivery & shipping
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label htmlFor="same-city" className="text-xs">Home city</Label>
                      <Input
                        id="same-city"
                        value={builder.sameCityName}
                        placeholder="Lahore"
                        onChange={(e) => updateBuilder("sameCityName", e.target.value)}
                        disabled={controlsDisabled}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="same-city-days" className="text-xs">Home city time</Label>
                      <Input
                        id="same-city-days"
                        value={builder.sameCityDays}
                        placeholder="2-3 days"
                        onChange={(e) => updateBuilder("sameCityDays", e.target.value)}
                        disabled={controlsDisabled}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="other-cities-days" className="text-xs">Other cities time</Label>
                      <Input
                        id="other-cities-days"
                        value={builder.otherCitiesDays}
                        placeholder="4-6 days"
                        onChange={(e) => updateBuilder("otherCitiesDays", e.target.value)}
                        disabled={controlsDisabled}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="free-above" className="text-xs">Free delivery above (Rs, optional)</Label>
                      <Input
                        id="free-above"
                        type="number"
                        min={0}
                        placeholder="e.g. 5000 (blank = none)"
                        value={builder.freeDeliveryAboveRs}
                        onChange={(e) => updateBuilder("freeDeliveryAboveRs", e.target.value)}
                        disabled={controlsDisabled}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2">
                      <div>
                        <Label htmlFor="express-delivery" className="text-xs">Express / next-day?</Label>
                        <p className="text-[11px] text-muted-foreground">Off = clearly says not available.</p>
                      </div>
                      <Switch
                        id="express-delivery"
                        checked={builder.expressAvailable}
                        onCheckedChange={(checked) => updateBuilder("expressAvailable", checked)}
                        disabled={controlsDisabled}
                      />
                    </div>
                  </div>

                  {builder.expressAvailable ? (
                    <div className="space-y-1">
                      <Label htmlFor="express-note" className="text-xs">Express details (optional)</Label>
                      <Input
                        id="express-note"
                        value={builder.expressNote}
                        placeholder="e.g. Same day in Lahore for Rs 400"
                        onChange={(e) => updateBuilder("expressNote", e.target.value)}
                        disabled={controlsDisabled}
                      />
                    </div>
                  ) : null}
                </CardContent>
              </Card>

              {/* Returns & Exchanges */}
              <Card className="shadow-xs">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <RotateCcw className="size-4 text-muted-foreground" />
                    Returns & exchanges
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2">
                      <Label htmlFor="returns-accepted" className="text-xs">Accept returns</Label>
                      <Switch
                        id="returns-accepted"
                        checked={builder.returnsAccepted}
                        onCheckedChange={(checked) => updateBuilder("returnsAccepted", checked)}
                        disabled={controlsDisabled}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2">
                      <Label htmlFor="exchanges-accepted" className="text-xs">Accept exchanges</Label>
                      <Switch
                        id="exchanges-accepted"
                        checked={builder.exchangesAccepted}
                        onCheckedChange={(checked) => updateBuilder("exchangesAccepted", checked)}
                        disabled={controlsDisabled}
                      />
                    </div>
                  </div>

                  {builder.returnsAccepted || builder.exchangesAccepted ? (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="space-y-1">
                        <Label htmlFor="return-window" className="text-xs">Window (days)</Label>
                        <Input
                          id="return-window"
                          type="number"
                          min={1}
                          value={builder.returnWindowDays}
                          onChange={(e) => updateBuilder("returnWindowDays", e.target.value)}
                          disabled={controlsDisabled}
                        />
                      </div>
                      <div className="space-y-1 sm:col-span-2">
                        <Label htmlFor="return-condition" className="text-xs">Condition</Label>
                        <Input
                          id="return-condition"
                          value={builder.returnCondition}
                          placeholder="unused and in original packaging"
                          onChange={(e) => updateBuilder("returnCondition", e.target.value)}
                          disabled={controlsDisabled}
                        />
                      </div>
                    </div>
                  ) : null}
                </CardContent>
              </Card>

              {/* Payments */}
              <Card className="shadow-xs">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <CreditCard className="size-4 text-muted-foreground" />
                    Payment methods & rules
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    {PAYMENT_METHOD_OPTIONS.map((opt) => {
                      const active = builder.paymentMethods.includes(opt.id);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          disabled={controlsDisabled}
                          onClick={() => togglePaymentMethod(opt.id)}
                          className={cn(
                            "rounded-full border px-3 py-1.5 font-medium text-xs transition-colors",
                            active
                              ? "border-emerald-600 bg-emerald-600 text-white"
                              : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
                          )}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="advance-note" className="text-xs">Advance deposit (optional)</Label>
                      <Input
                        id="advance-note"
                        value={builder.advanceNote}
                        placeholder="e.g. No advance needed"
                        onChange={(e) => updateBuilder("advanceNote", e.target.value)}
                        disabled={controlsDisabled}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="discounts-note" className="text-xs">Discounts rule</Label>
                      <Input
                        id="discounts-note"
                        value={builder.discountsNote}
                        placeholder="Prices are fixed; no extra discounts."
                        onChange={(e) => updateBuilder("discountsNote", e.target.value)}
                        disabled={controlsDisabled}
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="extra-notes" className="text-xs">Extra shop notes / FAQ (optional)</Label>
                    <Textarea
                      id="extra-notes"
                      rows={2}
                      value={builder.extraNotes}
                      placeholder="e.g. Support hours 10am-8pm. Bulk orders over 20 pcs get custom quotes."
                      onChange={(e) => updateBuilder("extraNotes", e.target.value)}
                      disabled={controlsDisabled}
                    />
                  </div>
                </CardContent>
              </Card>
            </>
          ) : (
            <Card className="shadow-xs">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">Raw policy text</CardTitle>
                <CardDescription className="text-xs">
                  Edit the exact text sent to the AI. Clearing it lets you switch back to the Guided builder.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Textarea
                  id="store-policy"
                  rows={14}
                  className="text-sm leading-relaxed"
                  maxLength={MAX_POLICY_TEXT_LENGTH}
                  value={rawPolicyText}
                  onChange={(e) => setRawPolicyText(e.target.value)}
                  disabled={controlsDisabled}
                />
              </CardContent>
            </Card>
          )}
        </div>

        {/* Live AI Preview */}
        <Card className="flex flex-col shadow-xs lg:col-span-5">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">What the AI sees</CardTitle>
            <CardDescription className="text-xs">
              Compiled live from your answers. The agent only promises facts listed here.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col gap-3">
            <pre className="min-h-[16rem] flex-1 whitespace-pre-wrap rounded-lg border bg-muted/30 p-3.5 font-sans text-xs leading-relaxed text-foreground/90">
              {compiledPolicy || "No policy configured yet. Fill out the fields to generate one."}
            </pre>
            <div className="space-y-1.5">
              <div className="flex items-center gap-3">
                <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn(
                      "h-full rounded-full transition-all",
                      tooLong ? "bg-destructive" : "bg-emerald-500",
                    )}
                    style={{ width: `${policyPct}%` }}
                  />
                </div>
                <span className={cn("shrink-0 text-[11px]", tooLong ? "text-destructive" : "text-muted-foreground")}>
                  {compiledPolicy.length} / {MAX_POLICY_TEXT_LENGTH}
                </span>
              </div>
              {tooLong ? (
                <p className="text-destructive text-xs">Shorten your policy text to save.</p>
              ) : null}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
