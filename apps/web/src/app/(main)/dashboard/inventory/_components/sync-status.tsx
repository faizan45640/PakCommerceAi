"use client";

import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { ArrowRight, Store } from "lucide-react";
import type { StoreProvider, StoreSummary } from "@pakcommerce/shared";

import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/dashboard/empty-state";
import { StatusBadge, type StatusTone } from "@/components/dashboard/status-badge";

const PROVIDER_LABELS: Record<StoreProvider, string> = {
  shopify: "Shopify",
  woocommerce: "WooCommerce",
  mock: "Demo Store",
};

const STATUS_META: Record<StoreSummary["status"], { label: string; tone: StatusTone }> = {
  connected: { label: "Connected", tone: "success" },
  error: { label: "Can't reach store", tone: "danger" },
  disconnected: { label: "Not connected", tone: "neutral" },
};

export function SyncStatus({ stores }: { stores: StoreSummary[] }) {
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="text-sm">Your stores</CardTitle>
        <CardAction>
          <Link href="/dashboard/store-sync" className="flex items-center gap-1 text-muted-foreground text-xs">
            Open Store Sync <ArrowRight className="size-4" />
          </Link>
        </CardAction>
      </CardHeader>
      <CardContent>
        {stores.length === 0 ? (
          <EmptyState
            icon={<Store className="size-5" />}
            title="No stores connected yet"
            description="Connect Shopify or WooCommerce on the Store Sync page."
            action={
              <Link href="/dashboard/store-sync" className="text-primary text-sm underline underline-offset-2">
                Open Store Sync
              </Link>
            }
            className="py-10"
          />
        ) : (
          <div className="flex flex-col divide-y divide-border">
            {stores.map((store) => {
              const status = STATUS_META[store.status];
              return (
                <div key={store.id} className="grid grid-cols-[1fr_auto] gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate font-medium text-sm leading-none">{store.name}</span>
                    <span className="text-muted-foreground text-xs leading-snug">
                      {PROVIDER_LABELS[store.provider]} · {store.productCount.toLocaleString()} products linked ·{" "}
                      {store.status === "connected" ? "gets stock automatically" : "not getting stock"}
                      {store.lastSyncedAt
                        ? ` · last import ${formatDistanceToNow(new Date(store.lastSyncedAt), { addSuffix: true })}`
                        : ""}
                    </span>
                    {store.status === "error" && store.lastSyncError ? (
                      <span className="truncate text-destructive text-xs">{store.lastSyncError}</span>
                    ) : null}
                  </div>
                  <StatusBadge label={status.label} tone={status.tone} className="self-start" />
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
