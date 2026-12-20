import { enqueueStockPush } from "./outbound-sync.js";
import { propagatePartnerStock } from "./partner-service.js";

export interface StockChangedInput {
  workspaceId: string;
  variantIds: string[];
  excludeStoreIds?: string[];
  triggeredBy?: "manual" | "order" | "adjustment" | "webhook";
  /** Partner propagation is disabled for updates that originate from a partner copy. */
  propagate?: boolean;
}

/** Fans a central stock change out to linked stores and auto-sync partner catalogs. */
export async function notifyStockChanged(input: StockChangedInput): Promise<void> {
  const uniqueIds = [...new Set(input.variantIds)];
  if (uniqueIds.length === 0) return;

  try {
    await enqueueStockPush({
      workspaceId: input.workspaceId,
      variantIds: uniqueIds,
      ...(input.excludeStoreIds ? { excludeStoreIds: input.excludeStoreIds } : {}),
      triggeredBy: input.triggeredBy ?? "manual",
    });
  } catch (error) {
    console.error("[stock-events] Outbound stock push failed:", error);
  }

  if (input.propagate !== false) {
    try {
      await propagatePartnerStock(input.workspaceId, uniqueIds);
    } catch (error) {
      console.error("[stock-events] Partner stock propagation failed:", error);
    }
  }
}
