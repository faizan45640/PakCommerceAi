import {
  COD_HIGH_VALUE_THRESHOLD_MINOR,
  formatRupees,
  type ApprovalAction,
  type ApprovalDecisionResult,
  type ApprovalReason,
  type ApprovalRequest,
  type ApprovalStatus,
} from "@pakcommerce/shared/approvals";

/**
 * Seller-facing words for the approval queue (T-094). Pure functions, so the
 * page stays thin and every sentence is tested.
 */

export type ApprovalTone = "success" | "warning" | "danger" | "info" | "neutral";

/** Statuses shown in the History view: everything that is no longer waiting. */
export const APPROVAL_HISTORY_STATUSES: ApprovalStatus[] = ["approved", "executed", "failed", "rejected", "expired"];

/** `#1A2B3C4D`: the same short reference the Orders pages use. */
export function orderRef(orderId: string): string {
  return `#${orderId.slice(0, 8).toUpperCase()}`;
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function requesterLabel(requestedBy: ApprovalRequest["requestedBy"]): string {
  switch (requestedBy) {
    case "ai_copilot":
      return "Rafiq (AI assistant)";
    case "ai_sales_agent":
      return "WhatsApp AI agent";
    case "system":
      return "Automation";
  }
}

const PRODUCT_FIELD_WORDS = { title: "name", description: "description", status: "status", tags: "tags" } as const;

/** One line saying what the AI wants to do, e.g. "Change the price of Lawn kurta (Medium) to Rs 3,800". */
export function approvalTitle(action: ApprovalAction): string {
  switch (action.kind) {
    case "order.confirm_ai_draft":
      return `Confirm order ${orderRef(action.orderId)} (${formatRupees(action.orderTotal.amountMinor)}, ${plural(action.itemCount, "item")})`;
    case "stock.update":
      return `Change the stock of ${action.productTitle} from ${action.currentQuantity} to ${action.proposedQuantity}`;
    case "courier.book_shipment":
      return `Book ${action.courier} for order ${orderRef(action.orderId)} (${
        action.paymentMethod === "cod" ? "cash on delivery" : "prepaid"
      }, ${formatRupees(action.orderTotal.amountMinor)})`;
    case "courier.cancel_shipment":
      return `Cancel the ${action.courier} shipment ${action.trackingNumber} for order ${orderRef(action.orderId)}`;
    case "product.update_price": {
      const name = action.variantTitle ? `${action.productTitle} (${action.variantTitle})` : action.productTitle;
      return `Change the price of ${name} to ${formatRupees(action.proposedPrice.amountMinor)}`;
    }
    case "product.update_product": {
      const fields = (Object.keys(action.changes) as (keyof typeof PRODUCT_FIELD_WORDS)[]).map(
        (field) => PRODUCT_FIELD_WORDS[field],
      );
      return `Edit the ${joinWords(fields)} of ${action.productTitle}`;
    }
  }
}

function joinWords(words: string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** Why this needs the seller, one short sentence per reason. */
export function reasonLabel(reason: ApprovalReason): string {
  switch (reason) {
    case "ai_confirms_order":
      return "Confirming takes the items out of stock";
    case "ai_changes_stock":
      return "The AI wants to change stock";
    case "cod_high_value":
      return `Cash on delivery of ${formatRupees(COD_HIGH_VALUE_THRESHOLD_MINOR)} or more`;
    case "customer_flagged":
      return "You marked this customer as risky";
    case "customer_has_returns":
      return "This customer has returned orders before";
    case "cancels_booked_shipment":
      return "The shipment is already booked";
    case "ai_changes_price":
      return "The AI wants to change a price";
    case "ai_changes_product":
      return "The AI wants to edit a product";
  }
}

/**
 * The status as the seller should read it. `approved` means approved but not
 * applied: nothing runs automatically yet, so it never reads as "done".
 */
export function approvalStatusLabel(status: ApprovalStatus): { label: string; tone: ApprovalTone } {
  switch (status) {
    case "pending":
      return { label: "Waiting for you", tone: "warning" };
    case "approved":
      return { label: "Approved, not applied yet", tone: "info" };
    case "executed":
      return { label: "Approved and done", tone: "success" };
    case "failed":
      return { label: "Approved, couldn't apply", tone: "danger" };
    case "rejected":
      return { label: "Rejected", tone: "neutral" };
    case "expired":
      return { label: "Expired, nothing changed", tone: "neutral" };
  }
}

/** "Expires in 3 hours". `urgent` when under two hours are left. */
export function expiryLabel(expiresAt: string, now: Date = new Date()): { label: string; urgent: boolean } {
  const minutes = Math.floor((new Date(expiresAt).getTime() - now.getTime()) / 60_000);
  if (minutes < 1) return { label: "Expiring now", urgent: true };
  if (minutes < 60) return { label: `Expires in ${plural(minutes, "minute")}`, urgent: true };
  const hours = Math.floor(minutes / 60);
  return { label: `Expires in ${plural(hours, "hour")}`, urgent: hours < 2 };
}

/** Where the record this action changes can be seen and changed by hand. */
export function approvalRecordLink(action: ApprovalAction): { href: string; label: string } {
  switch (action.kind) {
    case "order.confirm_ai_draft":
    case "courier.book_shipment":
    case "courier.cancel_shipment":
      return { href: `/dashboard/orders/${action.orderId}`, label: `Open order ${orderRef(action.orderId)}` };
    case "stock.update":
      return { href: "/dashboard/inventory", label: "Open Inventory" };
    case "product.update_price":
      return { href: "/dashboard/products", label: "Open Products" };
    case "product.update_product":
      return { href: `/dashboard/products/${action.productId}`, label: "Open product" };
  }
}

/** What the seller is told after deciding. */
export function decisionFeedback(result: ApprovalDecisionResult): {
  tone: "success" | "warning" | "error";
  title: string;
  description?: string;
} {
  if (result.request.status === "rejected") {
    return { tone: "success", title: "Rejected. Nothing was changed." };
  }
  switch (result.execution?.outcome) {
    case "executed":
      return { tone: "success", title: "Approved and done." };
    case "failed":
      return {
        tone: "error",
        title: "Approved, but it couldn't be applied.",
        description: result.execution.message ?? undefined,
      };
    case "not_run":
      return { tone: "warning", title: "Approved.", description: result.execution.message ?? undefined };
    default:
      return { tone: "success", title: "Approved." };
  }
}
