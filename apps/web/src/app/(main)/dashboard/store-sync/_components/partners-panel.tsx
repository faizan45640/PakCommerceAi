"use client";

import type { StoreSummary } from "@pakcommerce/shared";

import { SharedByYouCard } from "./shared-by-you";
import { SharedWithYouCard } from "./shared-with-you";

/** Outgoing and incoming sharing kept apart: side by side on wide screens, stacked on phones. */
export function PartnersPanel({ workspaceId, stores }: { workspaceId: string; stores: StoreSummary[] }) {
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <SharedByYouCard workspaceId={workspaceId} />
      <SharedWithYouCard workspaceId={workspaceId} stores={stores} />
    </div>
  );
}
