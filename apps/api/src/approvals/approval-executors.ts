import {
  APPROVAL_NOTE_MAX_LENGTH,
  approvalActionKindValues,
  type ApprovalActionKind,
  type ApprovalRequest,
} from "@pakcommerce/shared";

/**
 * What runs an approved action (T-093: stubs).
 *
 * One executor per action kind. The approval service calls the one for the
 * request's kind after a seller approves, and records the result:
 *   executed -> request becomes `executed`
 *   failed   -> request becomes `failed` with the message as failure_reason
 *   not_run  -> request stays `approved`; nothing changed
 *
 * Every executor is a stub for now: it changes nothing and returns `not_run`
 * with a line telling the seller where to do it by hand. That keeps the audit
 * trail honest: a request is only ever `executed` when something really ran.
 * Wiring a real executor (stock through adjust_stock, an order through
 * transition_order_status, ...) means replacing one entry in this map.
 */

export type ApprovalExecutorResult =
  | { outcome: "executed" }
  | { outcome: "failed"; message: string }
  | { outcome: "not_run"; message: string };

export type ApprovalExecutor = (request: ApprovalRequest) => Promise<ApprovalExecutorResult>;

export type ApprovalExecutors = Record<ApprovalActionKind, ApprovalExecutor>;

const DO_IT_BY_HAND: Record<ApprovalActionKind, string> = {
  "order.confirm_ai_draft": "Confirm the order from the Orders page.",
  "stock.update": "Change the stock from the Inventory page.",
  "courier.book_shipment": "Book the courier yourself.",
  "courier.cancel_shipment": "Cancel the shipment with the courier yourself.",
  "product.update_price": "Change the price on the product's page.",
  "product.update_product": "Edit the product on its page.",
};

function notConnectedYet(kind: ApprovalActionKind): ApprovalExecutor {
  return async () => ({
    outcome: "not_run",
    message: `Approved. Doing this automatically isn't connected yet, so nothing was changed. ${DO_IT_BY_HAND[kind]}`,
  });
}

export const stubApprovalExecutors: ApprovalExecutors = Object.fromEntries(
  approvalActionKindValues.map((kind) => [kind, notConnectedYet(kind)]),
) as ApprovalExecutors;

function clip(message: string): string {
  const trimmed = message.trim() || "The action could not run.";
  return trimmed.length <= APPROVAL_NOTE_MAX_LENGTH
    ? trimmed
    : `${trimmed.slice(0, APPROVAL_NOTE_MAX_LENGTH - 1)}…`;
}

/**
 * Runs the executor for the request's kind. An executor that throws is a
 * `failed` run, not a crash: the request must still end up in a final state.
 */
export async function runApprovalExecutor(
  executors: ApprovalExecutors,
  request: ApprovalRequest,
): Promise<ApprovalExecutorResult> {
  try {
    const result = await executors[request.action.kind](request);
    return result.outcome === "executed" ? result : { ...result, message: clip(result.message) };
  } catch (error) {
    return { outcome: "failed", message: clip(error instanceof Error ? error.message : String(error)) };
  }
}
