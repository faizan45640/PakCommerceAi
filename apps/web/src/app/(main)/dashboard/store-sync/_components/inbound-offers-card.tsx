"use client";

import * as React from "react";
import { formatDistanceToNow } from "date-fns";
import { Check, Inbox, X } from "lucide-react";
import type { StoreInboundOffer } from "@pakcommerce/shared";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PROVIDER_LABELS, ProviderIcon } from "@/components/store-sync/store-provider";
import { ApiRequestError } from "@/lib/api/api-client";
import {
  acceptInboundOffer,
  dismissInboundOffer,
  fetchInboundOffers,
} from "@/lib/api/stores";

interface InboundOffersCardProps {
  workspaceId: string;
  onAccepted?: () => void;
}

/** New products spotted on a store — seller must Allow before they enter PakCommerce. */
export function InboundOffersCard({ workspaceId, onAccepted }: InboundOffersCardProps) {
  const [offers, setOffers] = React.useState<StoreInboundOffer[]>([]);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const reload = React.useCallback(() => {
    fetchInboundOffers(workspaceId)
      .then(setOffers)
      .catch(() => setOffers([]));
  }, [workspaceId]);

  React.useEffect(() => {
    reload();
    const timer = window.setInterval(reload, 30_000);
    return () => window.clearInterval(timer);
  }, [reload]);

  async function handleAllow(offer: StoreInboundOffer) {
    setBusyId(offer.id);
    try {
      const result = await acceptInboundOffer(workspaceId, offer.id);
      setOffers((prev) => prev.filter((row) => row.id !== offer.id));
      toast.success(
        result.outcome === "updated"
          ? `Linked “${offer.title}” from ${offer.storeName}.`
          : `Allowed “${offer.title}” into PakCommerce.`,
      );
      onAccepted?.();
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Couldn't allow that product.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleIgnore(offer: StoreInboundOffer) {
    setBusyId(offer.id);
    try {
      await dismissInboundOffer(workspaceId, offer.id);
      setOffers((prev) => prev.filter((row) => row.id !== offer.id));
      toast.message(`Ignored “${offer.title}” from ${offer.storeName}.`);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : "Couldn't ignore that product.");
    } finally {
      setBusyId(null);
    }
  }

  if (offers.length === 0) return null;

  return (
    <Card className="border-amber-600/30">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Inbox className="size-4 text-amber-700 dark:text-amber-300" />
          New on your stores
          <Badge variant="secondary" className="text-[10px]">
            {offers.length}
          </Badge>
        </CardTitle>
        <CardDescription className="text-xs">
          These products appeared on Shopify or WooCommerce. Allow one to bring it into PakCommerce, or ignore it.
          Linked products still update by themselves.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y divide-border">
          {offers.map((offer) => {
            const busy = busyId === offer.id;
            return (
              <li
                key={offer.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-background">
                    {offer.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={offer.imageUrl} alt="" className="size-full object-cover" />
                    ) : (
                      <ProviderIcon provider={offer.provider} />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate font-medium text-sm">{offer.title}</p>
                    <p className="text-muted-foreground text-xs">
                      {offer.storeName} · {PROVIDER_LABELS[offer.provider]} ·{" "}
                      {formatDistanceToNow(new Date(offer.offeredAt), { addSuffix: true })}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 text-xs"
                    disabled={busy}
                    onClick={() => void handleIgnore(offer)}
                  >
                    <X className="size-3" />
                    Ignore
                  </Button>
                  <Button
                    size="sm"
                    className="h-7 gap-1 text-xs"
                    disabled={busy}
                    onClick={() => void handleAllow(offer)}
                  >
                    <Check className="size-3" />
                    {busy ? "Allowing…" : "Allow"}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
