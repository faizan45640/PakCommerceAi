"use client";

import * as React from "react";
import { ArrowDownToLine, ArrowUpFromLine, ChevronDown, Warehouse } from "lucide-react";

import { Card, CardContent } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

const STEPS = [
  {
    icon: ArrowDownToLine,
    title: "1. Import once",
    body: "Bring your products, prices, stock and photos in from Shopify or WooCommerce.",
  },
  {
    icon: Warehouse,
    title: "2. PakCommerce keeps the count",
    body: "Orders, cancellations, returns and your own edits all change one main stock number here.",
  },
  {
    icon: ArrowUpFromLine,
    title: "3. Stores update by themselves",
    body: "Every time that number changes, we send it to each store the product is listed on. You don't press anything.",
  },
] as const;

/** A short explainer of the sync model. Open for a new seller, folded once they have a store. */
export function HowSyncWorks({ defaultOpen }: { defaultOpen: boolean }) {
  const [open, setOpen] = React.useState(defaultOpen);

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <Card className="py-0">
        <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left">
          <span className="font-medium text-sm">How syncing works</span>
          <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <CardContent className="grid grid-cols-1 gap-3 px-4 pb-4 sm:grid-cols-3">
            {STEPS.map((step) => (
              <div key={step.title} className="flex gap-2.5 rounded-lg border bg-muted/30 p-3">
                <step.icon className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                <div className="space-y-0.5">
                  <p className="font-medium text-xs">{step.title}</p>
                  <p className="text-muted-foreground text-xs leading-relaxed">{step.body}</p>
                </div>
              </div>
            ))}
            <p className="text-muted-foreground text-xs sm:col-span-3">
              If a store&apos;s stock was changed there at the same time, we stop and ask you which number is right
              instead of guessing.
            </p>
          </CardContent>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
}
