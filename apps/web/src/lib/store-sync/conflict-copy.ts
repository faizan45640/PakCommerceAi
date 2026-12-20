import type { StockConflict } from "@pakcommerce/shared";

/**
 * The words for one stock conflict. Each choice names the number it keeps and
 * says exactly which side changes, so a seller can't overwrite the wrong store
 * by guessing what a button does. Mirrors `resolveStockConflict` in the API:
 * - keep_central sends PakCommerce's count to this one store (0 when untracked);
 * - keep_store sets PakCommerce to the store's count and sends it to the other stores.
 */

export type ConflictResolution = "keep_central" | "keep_store";

export interface ConflictChoice {
  resolution: ConflictResolution;
  /** Button label, e.g. "Use 8 from PakCommerce". */
  label: string;
  confirmTitle: string;
  /** What will change, one sentence per effect. */
  confirmBody: string[];
  confirmLabel: string;
}

export interface ConflictCopy {
  /** "Lawn 3-Piece · Medium" */
  itemName: string;
  /** Both sides agree again (someone fixed it by hand); one choice resumes updates. */
  alreadyMatches: boolean;
  pakcommerceCount: string;
  storeCount: string;
  pausedNote: string;
  choices: ConflictChoice[];
}

function pieces(count: number): string {
  return `${count} ${count === 1 ? "piece" : "pieces"}`;
}

export function conflictItemName(conflict: Pick<StockConflict, "productTitle" | "variantTitle">): string {
  return conflict.variantTitle ? `${conflict.productTitle} · ${conflict.variantTitle}` : conflict.productTitle;
}

export function conflictCopy(conflict: StockConflict): ConflictCopy {
  const store = conflict.storeName;
  const tracked = conflict.pakcommerceQuantity !== null;
  const central = conflict.pakcommerceQuantity ?? 0;
  const external = conflict.storeQuantity;
  const itemName = conflictItemName(conflict);
  const pausedNote = `Stock updates to ${store} are paused for this item until you choose.`;

  if (tracked && central === external) {
    return {
      itemName,
      alreadyMatches: true,
      pakcommerceCount: pieces(central),
      storeCount: pieces(external),
      pausedNote,
      choices: [
        {
          resolution: "keep_central",
          label: "Resume stock updates",
          confirmTitle: `Resume stock updates to ${store}?`,
          confirmBody: [
            `Both PakCommerce and ${store} now show ${pieces(central)}.`,
            `Future stock changes will go to ${store} again.`,
          ],
          confirmLabel: "Resume updates",
        },
      ],
    };
  }

  const keepCentral: ConflictChoice = {
    resolution: "keep_central",
    label: tracked ? `Use ${central} from PakCommerce` : "Use PakCommerce (set store to 0)",
    confirmTitle: `Set ${store} to ${central}?`,
    confirmBody: [
      tracked
        ? `${store} will change from ${external} to ${central} for ${itemName}.`
        : `PakCommerce doesn't count stock for ${itemName}, so ${store} will change from ${external} to 0.`,
      "PakCommerce and your other stores stay as they are.",
    ],
    confirmLabel: `Yes, set ${store} to ${central}`,
  };

  const keepStore: ConflictChoice = {
    resolution: "keep_store",
    label: `Use ${external} from ${store}`,
    confirmTitle: `Set PakCommerce to ${external}?`,
    confirmBody: [
      tracked
        ? `PakCommerce will change from ${central} to ${external} for ${itemName}.`
        : `PakCommerce will start counting stock for ${itemName} at ${external}.`,
      `Every other store that gets automatic stock updates for this item will also be set to ${external}.`,
      "Orders already placed don't change.",
    ],
    confirmLabel: `Yes, use ${external}`,
  };

  return {
    itemName,
    alreadyMatches: false,
    pakcommerceCount: tracked ? pieces(central) : "not counted",
    storeCount: pieces(external),
    pausedNote,
    choices: [keepCentral, keepStore],
  };
}
