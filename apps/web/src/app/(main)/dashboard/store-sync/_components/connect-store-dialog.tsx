"use client";

import * as React from "react";
import type { StoreProvider, StoreSummary } from "@pakcommerce/shared";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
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
import { ApiRequestError } from "@/lib/api/api-client";
import { connectStore, startShopifyOAuth, startWooCommerceOAuth } from "@/lib/api/stores";
import { cn } from "@/lib/utils";

import { PROVIDER_LABELS, ProviderIcon } from "@/components/store-sync/store-provider";

interface ConnectStoreDialogProps {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConnected: (store: StoreSummary) => void;
}

export function ConnectStoreDialog({ workspaceId, open, onOpenChange, onConnected }: ConnectStoreDialogProps) {
  const [provider, setProvider] = React.useState<StoreProvider>("shopify");
  const [storeName, setStoreName] = React.useState("");
  const [storeUrl, setStoreUrl] = React.useState("");
  const [accessToken, setAccessToken] = React.useState("");
  const [shopifyManual, setShopifyManual] = React.useState(false);
  const [wooManual, setWooManual] = React.useState(false);
  const [consumerKey, setConsumerKey] = React.useState("");
  const [consumerSecret, setConsumerSecret] = React.useState("");
  const [connecting, setConnecting] = React.useState(false);

  const usesRedirect = (provider === "shopify" && !shopifyManual) || (provider === "woocommerce" && !wooManual);

  function resetForm() {
    setStoreName("");
    setStoreUrl("");
    setAccessToken("");
    setConsumerKey("");
    setConsumerSecret("");
  }

  async function handleConnect(event: React.FormEvent) {
    event.preventDefault();
    if (connecting) return;
    setConnecting(true);
    try {
      if (provider === "shopify" && !shopifyManual) {
        const { installUrl } = await startShopifyOAuth(workspaceId, storeUrl.trim());
        window.location.assign(installUrl);
        return;
      }

      if (provider === "woocommerce" && !wooManual) {
        const { installUrl } = await startWooCommerceOAuth(workspaceId, storeUrl.trim());
        window.location.assign(installUrl);
        return;
      }

      const created =
        provider === "shopify"
          ? await connectStore({
              workspaceId,
              provider: "shopify",
              name: storeName.trim() || undefined,
              storeUrl: storeUrl.trim(),
              credentials: { accessToken: accessToken.trim(), apiVersion: "2026-01", grantType: "static" },
            })
          : provider === "woocommerce"
            ? await connectStore({
                workspaceId,
                provider: "woocommerce",
                name: storeName.trim() || undefined,
                storeUrl: storeUrl.trim(),
                credentials: { consumerKey: consumerKey.trim(), consumerSecret: consumerSecret.trim() },
              })
            : await connectStore({
                workspaceId,
                provider: "mock",
                name: storeName.trim() || "PakCommerce Demo Store",
                storeUrl: "https://demo.pakcommerce.local",
                credentials: { fixture: "pakistani_apparel" },
              });

      onConnected(created);
      onOpenChange(false);
      resetForm();
      toast.success(`${created.name} connected`);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not connect store.");
    } finally {
      setConnecting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Connect a store</DialogTitle>
          <DialogDescription className="text-xs">
            Your store login is checked right away and stored securely. It is never shown again in the browser.
          </DialogDescription>
        </DialogHeader>

        <form className="space-y-4" onSubmit={handleConnect}>
          <div className="grid grid-cols-3 gap-2">
            {(["shopify", "woocommerce", "mock"] as const).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setProvider(item)}
                className={cn(
                  "flex flex-col items-center gap-1.5 rounded-lg border p-2.5 text-xs transition-colors",
                  provider === item ? "border-emerald-600 bg-emerald-500/10 font-medium" : "hover:bg-muted/60",
                )}
              >
                <ProviderIcon provider={item} />
                {PROVIDER_LABELS[item]}
              </button>
            ))}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="store-name" className="text-xs">
              Display name (optional)
            </Label>
            <Input
              id="store-name"
              value={storeName}
              onChange={(e) => setStoreName(e.target.value)}
              placeholder={provider === "mock" ? "PakCommerce Demo Store" : "My Shop"}
            />
          </div>

          {provider !== "mock" ? (
            <div className="space-y-1.5">
              <Label htmlFor="store-url" className="text-xs">
                Store address
              </Label>
              <Input
                id="store-url"
                required
                value={storeUrl}
                onChange={(e) => setStoreUrl(e.target.value)}
                placeholder={provider === "shopify" ? "my-shop.myshopify.com" : "https://shop.example.pk"}
              />
            </div>
          ) : (
            <p className="rounded-lg border bg-muted/30 p-3 text-muted-foreground text-xs">
              Adds 3 sample products (Lawn 3-Piece, Black Kurta, Peshawari Chappal) so you can try syncing without a real
              store.
            </p>
          )}

          {provider === "shopify" ? (
            <div className="space-y-2.5">
              {!shopifyManual ? (
                <p className="rounded-lg border border-emerald-600/20 bg-emerald-500/5 p-3 text-muted-foreground text-xs">
                  We&apos;ll open Shopify so you can approve access in one click. Your store must sell in PKR.
                </p>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="shopify-token" className="text-xs">
                    Admin API access token
                  </Label>
                  <Input
                    id="shopify-token"
                    type="password"
                    required
                    value={accessToken}
                    onChange={(e) => setAccessToken(e.target.value)}
                    placeholder="shpat_…"
                  />
                </div>
              )}
              <button
                type="button"
                onClick={() => setShopifyManual((prev) => !prev)}
                className="text-muted-foreground text-xs underline-offset-4 hover:text-foreground hover:underline"
              >
                {shopifyManual ? "Connect in one click instead" : "I have an access token instead"}
              </button>
            </div>
          ) : null}

          {provider === "woocommerce" ? (
            <div className="space-y-2.5">
              {!wooManual ? (
                <p className="rounded-lg border border-violet-600/20 bg-violet-500/5 p-3 text-muted-foreground text-xs">
                  We&apos;ll open your WordPress store so you can click <strong>Approve</strong> once. Your store must
                  sell in PKR.
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="wc-key" className="text-xs">
                      Consumer key
                    </Label>
                    <Input
                      id="wc-key"
                      type="password"
                      required
                      value={consumerKey}
                      onChange={(e) => setConsumerKey(e.target.value)}
                      placeholder="ck_…"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="wc-secret" className="text-xs">
                      Consumer secret
                    </Label>
                    <Input
                      id="wc-secret"
                      type="password"
                      required
                      value={consumerSecret}
                      onChange={(e) => setConsumerSecret(e.target.value)}
                      placeholder="cs_…"
                    />
                  </div>
                </div>
              )}
              <button
                type="button"
                onClick={() => setWooManual((prev) => !prev)}
                className="text-muted-foreground text-xs underline-offset-4 hover:text-foreground hover:underline"
              >
                {wooManual ? "Connect in one click instead" : "I have a consumer key and secret instead"}
              </button>
            </div>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={connecting}>
              {connecting
                ? usesRedirect
                  ? "Opening…"
                  : "Checking…"
                : provider === "shopify" && !shopifyManual
                  ? "Continue to Shopify"
                  : provider === "woocommerce" && !wooManual
                    ? "Continue to WooCommerce"
                    : "Check and connect"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
