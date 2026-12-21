import type { PartnerAccessLogEntry } from "@/lib/api/stores";

/** Words for partner sharing. The two permissions read as what the partner may do, not as internal names. */

export type PartnerPermission = "view_only" | "auto_sync";

export const PARTNER_PERMISSION_COPY: Record<PartnerPermission, { label: string; description: string }> = {
  view_only: {
    label: "Can view",
    description: "They see your products, prices and stock. They can't copy anything.",
  },
  auto_sync: {
    label: "Can view and resell",
    description:
      "They can copy your products into their catalog and list them on their own stores. Their stock follows yours automatically.",
  },
};

const ACCESS_ACTION_COPY: Record<PartnerAccessLogEntry["action"], string> = {
  view_catalog: "looked at your shared products",
  import_product: "copied a product into their catalog",
  publish_product: "listed one of your products on their store",
};

/** "ali@boutique.pk copied a product into their catalog" */
export function describePartnerAccess(entry: Pick<PartnerAccessLogEntry, "partner_email" | "action">): string {
  return `${entry.partner_email} ${ACCESS_ACTION_COPY[entry.action]}`;
}

/** What a share covers: the whole catalog, one category or one product. */
export function shareScopeLabel(
  share: { category_id: string | null; product_id: string | null },
  categoryName?: (id: string) => string | undefined,
): string {
  if (share.product_id) return "One product";
  if (share.category_id) {
    const name = categoryName?.(share.category_id);
    return name ? `Category: ${name}` : "One category";
  }
  return "Whole catalog";
}

export interface PartnerImportOutcome {
  created: boolean;
  publishedStoreId: string | null;
}

/** Toast after "Add to my catalog". Never publishes, so it says where the copy is and isn't. */
export function catalogImportMessage(result: PartnerImportOutcome): string {
  return result.created
    ? "Added to your catalog. It isn't listed on any of your stores yet."
    : "This product is already in your catalog.";
}

/** Toast after "List on a store". An existing listing comes back without a store id. */
export function storeListingMessage(result: PartnerImportOutcome, storeName: string): string {
  return result.publishedStoreId
    ? `Listed on ${storeName}. Its stock will follow your partner's automatically.`
    : `It's already listed on ${storeName}. Nothing changed.`;
}
