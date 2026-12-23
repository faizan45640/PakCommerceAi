import type { StoreSummary, SyncLog } from "@pakcommerce/shared";

/**
 * Words for store imports. A "sync log" is one run of "Import from store":
 * products come IN from Shopify/WooCommerce to PakCommerce. Stock going OUT is
 * automatic and never shows up here, so nothing in this file says "sync".
 */

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "Brought in 12 products: 3 new, 9 updated." Plus a second sentence for anything left out. */
export function importResultSentence(
  log: Pick<SyncLog, "status" | "fetchedCount" | "createdCount" | "updatedCount" | "skippedCount" | "errorSummary">,
): string {
  if (log.status === "running") return "Bringing products in…";
  if (log.status === "failed") {
    const summary = log.errorSummary ?? "The store didn't answer.";
    if (/inventory update|product update|Default Title/i.test(summary)) {
      return `Couldn't send stock update. ${summary}`;
    }
    if (/variants have not been changed|do not belong to the product|Shopify request failed \(422\)/i.test(summary)) {
      return `Couldn't send product changes. ${summary}`;
    }
    return `Couldn't bring products in. ${summary}`;
  }
  if (log.fetchedCount === 0) return "The store has no products yet, so there was nothing to bring in.";

  const brought = log.createdCount + log.updatedCount;
  const parts: string[] = [];
  if (log.createdCount > 0) parts.push(`${log.createdCount} new`);
  if (log.updatedCount > 0) parts.push(`${log.updatedCount} updated`);

  const main =
    brought === 0
      ? "No products were brought in."
      : `Brought in ${plural(brought, "product", "products")}: ${parts.join(", ")}.`;
  if (log.skippedCount === 0) return main;
  return `${main} ${plural(log.skippedCount, "product was", "products were")} left out because ${
    log.skippedCount === 1 ? "it has" : "they have"
  } no sizes or prices, or couldn't be read.`;
}

export type ImportTone = "good" | "warning" | "bad" | "busy";

/** Short badge for one import run. */
export function importStatusLabel(status: SyncLog["status"]): { label: string; tone: ImportTone } {
  switch (status) {
    case "succeeded":
      return { label: "Done", tone: "good" };
    case "partial":
      return { label: "Done, some left out", tone: "warning" };
    case "failed":
      return { label: "Didn't work", tone: "bad" };
    default:
      return { label: "Importing", tone: "busy" };
  }
}

/** Badge for a connected store. "error" means PakCommerce can't reach it right now. */
export function storeConnectionLabel(status: StoreSummary["status"]): { label: string; tone: ImportTone } {
  switch (status) {
    case "connected":
      return { label: "Connected", tone: "good" };
    case "error":
      return { label: "Can't reach store", tone: "bad" };
    default:
      return { label: "Not connected", tone: "bad" };
  }
}

/** Toast after "Import from store". */
export function importToast(storeName: string, log: Parameters<typeof importResultSentence>[0]): string {
  return `${storeName}: ${importResultSentence(log)}`;
}

export interface StockSendSkipReasons {
  notListed: number;
  paused: number;
  conflict: number;
  untracked: number;
}

export interface StockSendResult {
  updated: number;
  failed: number;
  skipReasons?: StockSendSkipReasons;
  errors: string[];
}

/**
 * After "Send stock now" (a product, or a manual stock list). Stock goes OUT
 * from PakCommerce, so the sentence always says "sent" and where to.
 */
export function stockSentMessage(
  result: StockSendResult,
  target?: string,
): { text: string; tone: "success" | "warning" | "info" } {
  const to = target ? ` to ${target}` : "";
  if (result.failed > 0) {
    const first = result.errors[0] ? ` First problem: ${result.errors[0]}` : "";
    return {
      text: `Sent stock for ${plural(result.updated, "item", "items")}${to}. ${result.failed} couldn't be sent.${first}`,
      tone: "warning",
    };
  }
  if (result.updated === 0) {
    const reasons = result.skipReasons;
    if (reasons) {
      if (reasons.untracked > 0 && reasons.paused === 0 && reasons.conflict === 0 && reasons.notListed === 0) {
        return {
          text: `Nothing was sent: stock tracking is off for this product. Enable tracking and set a quantity first.`,
          tone: "warning",
        };
      }
      if (reasons.conflict > 0 && reasons.untracked === 0 && reasons.paused === 0 && reasons.notListed === 0) {
        return {
          text: `Nothing was sent: resolve the open stock conflict on ${target ?? "this store"} first.`,
          tone: "warning",
        };
      }
      if (reasons.paused > 0 && reasons.untracked === 0 && reasons.conflict === 0 && reasons.notListed === 0) {
        return {
          text: `Nothing was sent: stock updates are paused on ${target ?? "this store"}.`,
          tone: "info",
        };
      }
      if (reasons.notListed > 0 && reasons.untracked === 0 && reasons.paused === 0 && reasons.conflict === 0) {
        return {
          text: `Nothing was sent: it isn't listed on ${target ?? "a connected store"} yet.`,
          tone: "info",
        };
      }
      const parts: string[] = [];
      if (reasons.untracked > 0) parts.push("stock tracking is off");
      if (reasons.conflict > 0) parts.push("there is an open stock conflict");
      if (reasons.paused > 0) parts.push("stock updates are paused");
      if (reasons.notListed > 0) parts.push("not listed on a connected store");
      if (parts.length > 0) {
        return {
          text: `Nothing was sent: ${parts.join(", ")}.`,
          tone: "warning",
        };
      }
    }
    return {
      text: `Nothing was sent: it isn't listed on ${target ?? "a connected store"}, or stock updates there are paused.`,
      tone: "info",
    };
  }
  return { text: `Sent the current stock for ${plural(result.updated, "item", "items")}${to || " to your stores"}.`, tone: "success" };
}
