import { createApiSupabaseAdminClient } from "../lib/supabase.js";
import { notifyStockChanged } from "./stock-events.js";
import { decideInboundStockChange } from "./stock-sync-logic.js";
import { setStoreStock } from "./store-stock.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function untyped(client: unknown): any {
  return client;
}

export interface ApplyInboundStockInput {
  linkId: string;
  storeId: string;
  workspaceId: string;
  sellerId: string;
  productId: string;
  variantId: string;
  storeQty: number;
  note: string;
  externalLocationId?: string | null;
}

/**
 * Applies a stock value reported by a connected store through the three-way
 * conflict check (UC-05): a legitimate store-side change updates central stock
 * and fans out to other stores/partners; a two-sided change is flagged for the
 * seller instead of silently overwriting either side.
 */
export async function applyInboundStoreStock(
  input: ApplyInboundStockInput,
): Promise<"applied" | "noop" | "conflict"> {
  const admin = createApiSupabaseAdminClient();
  const nowIso = new Date().toISOString();
  const storeQty = Math.max(0, Math.round(input.storeQty));

  const [{ data: variant }, { data: link }] = await Promise.all([
    untyped(admin)
      .from("product_variants")
      .select("quantity_on_hand, track_inventory")
      .eq("id", input.variantId)
      .eq("workspace_id", input.workspaceId)
      .maybeSingle(),
    untyped(admin)
      .from("product_external_links")
      .select("id, sync_enabled, last_synced_qty, conflict_external_qty")
      .eq("id", input.linkId)
      .maybeSingle(),
  ]);

  if (!variant || !link || !link.sync_enabled) return "noop";

  const centralQty =
    typeof variant.quantity_on_hand === "number" ? variant.quantity_on_hand : 0;
  const lastSyncedQty =
    typeof link.last_synced_qty === "number" ? link.last_synced_qty : null;
  const decision = decideInboundStockChange({ centralQty, storeQty, lastSyncedQty });
  const locationPatch = input.externalLocationId
    ? { external_location_id: input.externalLocationId }
    : {};

  if (decision === "flag_conflict") {
    await untyped(admin)
      .from("product_external_links")
      .update({
        conflict_external_qty: storeQty,
        conflict_detected_at: nowIso,
        ...locationPatch,
        updated_at: nowIso,
      })
      .eq("id", input.linkId);
    return "conflict";
  }

  if (decision === "apply_store") {
    const result = await setStoreStock({
      workspaceId: input.workspaceId,
      variantId: input.variantId,
      targetQuantity: storeQty,
      performedBy: input.sellerId,
      note: input.note,
      reason: "correction",
      ensureTracked: true,
    });

    if (!result.applied && result.reason === "stock_below_reserved") {
      await untyped(admin)
        .from("product_external_links")
        .update({
          conflict_external_qty: storeQty,
          conflict_detected_at: nowIso,
          ...locationPatch,
          updated_at: nowIso,
        })
        .eq("id", input.linkId);
      return "conflict";
    }

    if (result.applied || result.reason === "stock_unchanged") {
      await untyped(admin)
        .from("product_external_links")
        .update({
          conflict_external_qty: null,
          conflict_detected_at: null,
          last_synced_qty: storeQty,
          last_synced_at: nowIso,
          ...locationPatch,
          updated_at: nowIso,
        })
        .eq("id", input.linkId);

      if (result.applied) {
        void notifyStockChanged({
          workspaceId: input.workspaceId,
          variantIds: [input.variantId],
          excludeStoreIds: [input.storeId],
          triggeredBy: "webhook",
        });
      }
      return "applied";
    }

    return "noop";
  }

  // noop: either both sides agree or the store is echoing a stale baseline.
  if (link.conflict_external_qty !== null && storeQty === centralQty) {
    await untyped(admin)
      .from("product_external_links")
      .update({
        conflict_external_qty: null,
        conflict_detected_at: null,
        last_synced_qty: storeQty,
        last_synced_at: nowIso,
        ...locationPatch,
        updated_at: nowIso,
      })
      .eq("id", input.linkId);
  } else if (input.externalLocationId) {
    await untyped(admin)
      .from("product_external_links")
      .update({ external_location_id: input.externalLocationId, updated_at: nowIso })
      .eq("id", input.linkId);
  }

  return "noop";
}
