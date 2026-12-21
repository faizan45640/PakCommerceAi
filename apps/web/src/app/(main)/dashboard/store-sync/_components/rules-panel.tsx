"use client";

import Link from "next/link";
import { ArrowUpFromLine } from "lucide-react";
import type { StoreSummary } from "@pakcommerce/shared";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

import { CategoryRulesCard } from "./category-rules";
import { LevelTag } from "./level-tag";
import { StockPushListsCard } from "./stock-push-lists";

/** Level 1: the engine itself. Nothing to configure, so it explains instead of asking. */
function AutomaticStockUpdatesCard({ stores }: { stores: StoreSummary[] }) {
  const connected = stores.filter((store) => store.status === "connected");

  return (
    <Card className="border-emerald-600/30">
      <CardHeader className="pb-3">
        <LevelTag level={1} label="Always on" />
        <CardTitle className="flex items-center gap-2 text-sm">
          <ArrowUpFromLine className="size-4 text-emerald-600" />
          Automatic stock updates
        </CardTitle>
        <CardDescription className="text-xs leading-relaxed">
          Whenever stock changes in PakCommerce (a new order, a cancellation, a return or your own edit), every store a
          product is listed on gets the new number right away. You don&apos;t need to set anything up.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-xs">
        <p>
          {connected.length === 0 ? (
            <span className="text-muted-foreground">No store is connected yet, so there is nowhere to send stock.</span>
          ) : (
            <>
              <span className="text-muted-foreground">Sending to: </span>
              <span className="font-medium">{connected.map((store) => store.name).join(", ")}</span>
            </>
          )}
        </p>
        <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
          <li>
            To stop updates for one product on one store, open it on the{" "}
            <Link href="/dashboard/products" className="font-medium text-foreground underline underline-offset-2">
              Products page
            </Link>{" "}
            and switch off <strong className="text-foreground">Auto stock updates</strong> for that store.
          </li>
          <li>
            If a store&apos;s stock was changed there too, updates for that item pause until you pick the right number.
          </li>
        </ul>
      </CardContent>
    </Card>
  );
}

/** The Rules tab: the three sync rules in order of importance, so their relationship is visible at a glance. */
export function RulesPanel({ workspaceId, stores }: { workspaceId: string; stores: StoreSummary[] }) {
  return (
    <div className="flex flex-col gap-4">
      <AutomaticStockUpdatesCard stores={stores} />
      <CategoryRulesCard workspaceId={workspaceId} stores={stores} />
      <StockPushListsCard workspaceId={workspaceId} stores={stores} />
    </div>
  );
}
