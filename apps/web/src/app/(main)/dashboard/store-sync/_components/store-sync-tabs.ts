/** The Store Sync page's tabs. Plain module so the server page can read it too. */
export const STORE_SYNC_TABS = ["stores", "rules", "partners"] as const;

export type StoreSyncTab = (typeof STORE_SYNC_TABS)[number];

export const STORE_SYNC_PATH = "/dashboard/store-sync";

export function isStoreSyncTab(value: unknown): value is StoreSyncTab {
  return typeof value === "string" && (STORE_SYNC_TABS as readonly string[]).includes(value);
}

/** Link to one tab of the Store Sync page, e.g. from Inventory or a product page. */
export function storeSyncHref(tab: StoreSyncTab = "stores"): string {
  return tab === "stores" ? STORE_SYNC_PATH : `${STORE_SYNC_PATH}?tab=${tab}`;
}
