import { createApiSupabaseAdminClient } from "../lib/supabase.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function untyped(client: unknown): any {
  return client;
}

export interface SetStoreStockInput {
  workspaceId: string;
  variantId: string;
  targetQuantity: number;
  performedBy: string;
  note: string;
  reason?: "correction" | "sale" | "return";
  /** Ensures inventory tracking is on before writing (used when resolving conflicts). */
  ensureTracked?: boolean;
}

export interface SetStoreStockResult {
  applied: boolean;
  reason: string | null;
}

const BENIGN_GUARDS = [
  "stock_unchanged",
  "stock_not_tracked",
  "variant_not_found",
  "stock_below_reserved",
  "stock_negative",
];

/**
 * Applies stock coming from a connected store (webhook, import, conflict
 * resolution or partner propagation). It goes through `apply_store_stock()` so
 * the variant row is locked and the `stock_movements` audit row is written in
 * the same transaction — the same invariant `adjust_stock()` enforces (DD-08).
 */
export async function setStoreStock(input: SetStoreStockInput): Promise<SetStoreStockResult> {
  const admin = createApiSupabaseAdminClient();
  const targetQuantity = Math.max(0, Math.round(input.targetQuantity));

  if (!input.performedBy) {
    throw new Error("A seller id is required to record a store stock movement.");
  }

  if (input.ensureTracked) {
    await untyped(admin)
      .from("product_variants")
      .update({ track_inventory: true })
      .eq("id", input.variantId)
      .eq("workspace_id", input.workspaceId)
      .eq("track_inventory", false);
    await untyped(admin)
      .from("product_variants")
      .update({ quantity_on_hand: 0 })
      .eq("id", input.variantId)
      .eq("workspace_id", input.workspaceId)
      .is("quantity_on_hand", null);
  }

  const { error } = await untyped(admin).rpc("apply_store_stock", {
    p_workspace_id: input.workspaceId,
    p_variant_id: input.variantId,
    p_target_quantity: targetQuantity,
    p_reason: input.reason ?? "correction",
    p_note: input.note,
    p_performed_by: input.performedBy,
  });

  if (!error) return { applied: true, reason: null };

  const message = error.message ?? "";
  const benign = BENIGN_GUARDS.find((guard) => message.includes(guard));
  if (benign) {
    return { applied: false, reason: benign };
  }
  throw new Error(message, { cause: error });
}
