export type InboundStockDecision = "noop" | "apply_store" | "flag_conflict";

export interface InboundStockInput {
  /** Current central (PakCommerce) quantity. */
  centralQty: number;
  /** Quantity reported by the connected store. */
  storeQty: number;
  /** Quantity last confirmed on the store; null when never synced. */
  lastSyncedQty: number | null;
}

/**
 * Three-way stock comparison (UC-05 / Figure B.1):
 *
 * - central === store: nothing moved, or an echo of our own update.
 * - central === lastSynced: only the store changed → accept the store value.
 * - store === lastSynced: only central changed → wait for our outbound push.
 * - neither matches: both sides changed to different values → flag a conflict.
 *
 * When there is no baseline yet (`lastSyncedQty === null`), a differing store
 * value is treated as a store-side change so the first webhook after a manual
 * link still converges.
 */
export function decideInboundStockChange(input: InboundStockInput): InboundStockDecision {
  const central = Math.max(0, Math.round(input.centralQty));
  const store = Math.max(0, Math.round(input.storeQty));

  if (store === central) return "noop";
  if (input.lastSyncedQty === null) return "apply_store";
  const lastSynced = Math.max(0, Math.round(input.lastSyncedQty));
  if (central === lastSynced) return "apply_store";
  if (store === lastSynced) return "noop";
  return "flag_conflict";
}
