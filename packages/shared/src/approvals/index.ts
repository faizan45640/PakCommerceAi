import { z } from "zod";

import { customerTagSchema } from "@pakcommerce/shared/customers";
import { moneySchema } from "@pakcommerce/shared/products";

/**
 * Human approval contract (T-091).
 *
 * Which AI and automation actions must wait for a seller's approval, what a
 * request for that approval carries, and how it moves from pending to done.
 * T-092 stores it (`approval_requests`), T-093 serves it, T-094 shows it.
 */

export const approvalsContractVersion = "2026-12-20";

/**
 * The actions that go through the approval queue.
 *
 * - `order.confirm_ai_draft`: confirm an order the AI drafted. Confirming
 *   deducts stock, so the AI never does it alone unless the seller opted in.
 * - `stock.update`: set a variant's quantity on hand to a proposed number.
 * - `courier.book_shipment`: hand an order to a courier.
 * - `courier.cancel_shipment`: cancel a shipment that is already booked.
 * - `product.update_price`: change a variant's selling price (and optional
 *   compare-at price). Rafiq's `updateProductPrice` (FR-08, FR-18).
 * - `product.update_product`: change a product's title, description, status
 *   or tags. Rafiq's `updateProductDetails` (FR-08, FR-18).
 */
export const approvalActionKindValues = [
  "order.confirm_ai_draft",
  "stock.update",
  "courier.book_shipment",
  "courier.cancel_shipment",
  "product.update_price",
  "product.update_product",
] as const;

/**
 * Who asked for the action. `seller` actions run directly and never create a
 * request; the value exists so `approvalRequirement` can say so.
 */
export const approvalRequesterValues = ["ai_copilot", "ai_sales_agent", "system", "seller"] as const;

/** Why a request needs a human. A request carries every reason that applied. */
export const approvalReasonValues = [
  "ai_confirms_order",
  "ai_changes_stock",
  "cod_high_value",
  "customer_flagged",
  "customer_has_returns",
  "cancels_booked_shipment",
  "ai_changes_price",
  "ai_changes_product",
] as const;

export const approvalStatusValues = [
  "pending",
  "approved",
  "rejected",
  "expired",
  "executed",
  "failed",
] as const;

/** Who moves a request between statuses. The AI is never one of them. */
export const approvalActorValues = ["seller", "system"] as const;

/** What an approved action changes. */
export const approvalEntityTypeValues = ["order", "product", "product_variant"] as const;

export const approvalActionKindSchema = z.enum(approvalActionKindValues);
export const approvalRequesterSchema = z.enum(approvalRequesterValues);
export const approvalReasonSchema = z.enum(approvalReasonValues);
export const approvalStatusSchema = z.enum(approvalStatusValues);
export const approvalActorSchema = z.enum(approvalActorValues);
export const approvalEntityTypeSchema = z.enum(approvalEntityTypeValues);

export type ApprovalActionKind = z.infer<typeof approvalActionKindSchema>;
export type ApprovalRequester = z.infer<typeof approvalRequesterSchema>;
export type ApprovalReason = z.infer<typeof approvalReasonSchema>;
export type ApprovalStatus = z.infer<typeof approvalStatusSchema>;
export type ApprovalActor = z.infer<typeof approvalActorSchema>;
export type ApprovalEntityType = z.infer<typeof approvalEntityTypeSchema>;

/** A pending request that nobody decides on expires after this long. */
export const APPROVAL_TTL_HOURS = 24;

/**
 * A cash-on-delivery shipment at or above this total is risky to book without
 * a look: a refused parcel costs the seller both ways. PKR 20,000, in minor units.
 */
export const COD_HIGH_VALUE_THRESHOLD_MINOR = 2_000_000;

export const APPROVAL_NOTE_MAX_LENGTH = 500;

const idSchema = z.uuid();
const isoDateTimeSchema = z.iso.datetime({ offset: true });
const courierNameSchema = z.string().trim().min(1).max(60);

// ---------------------------------------------------------------------------
// Proposed actions: what will run if the seller approves
// ---------------------------------------------------------------------------

export const confirmAiDraftActionSchema = z.object({
  kind: z.literal("order.confirm_ai_draft"),
  orderId: idSchema,
  /** The WhatsApp thread the draft came from; null for a copilot draft. */
  conversationId: idSchema.nullable(),
  orderTotal: moneySchema,
  itemCount: z.int().positive(),
});

export const stockUpdateActionSchema = z.object({
  kind: z.literal("stock.update"),
  variantId: idSchema,
  productTitle: z.string().trim().min(1).max(180),
  /** Quantity on hand when the AI proposed the change, for the diff preview. */
  currentQuantity: z.int().nonnegative(),
  proposedQuantity: z.int().nonnegative(),
  reason: z.string().trim().max(APPROVAL_NOTE_MAX_LENGTH).nullable(),
});

export const bookShipmentActionSchema = z.object({
  kind: z.literal("courier.book_shipment"),
  orderId: idSchema,
  courier: courierNameSchema,
  paymentMethod: z.enum(["cod", "prepaid"]),
  orderTotal: moneySchema,
});

export const cancelShipmentActionSchema = z.object({
  kind: z.literal("courier.cancel_shipment"),
  orderId: idSchema,
  courier: courierNameSchema,
  trackingNumber: z.string().trim().min(1).max(80),
  reason: z.string().trim().max(APPROVAL_NOTE_MAX_LENGTH).nullable(),
});

export const priceUpdateActionSchema = z
  .object({
    kind: z.literal("product.update_price"),
    variantId: idSchema,
    productTitle: z.string().trim().min(1).max(180),
    variantTitle: z.string().trim().min(1).max(160).nullable(),
    /** The price when the AI proposed the change, for the diff preview. */
    currentPrice: moneySchema,
    proposedPrice: moneySchema,
    /** Strike-through price for a sale. Null leaves it unchanged. */
    proposedCompareAtPrice: moneySchema.nullable(),
    reason: z.string().trim().max(APPROVAL_NOTE_MAX_LENGTH).nullable(),
  })
  .refine((action) => action.proposedPrice.amountMinor > 0, {
    path: ["proposedPrice"],
    message: "A price must be above zero.",
  });

/** The product fields Rafiq may change. Every field is optional; only the ones present change. */
export const productDetailsFieldsSchema = z
  .object({
    title: z.string().trim().min(1).max(255),
    description: z.string().trim().max(5000).nullable(),
    status: z.enum(["active", "draft", "archived"]),
    tags: z.array(z.string().trim().min(1).max(50)).max(50),
  })
  .partial();

export const productUpdateActionSchema = z
  .object({
    kind: z.literal("product.update_product"),
    productId: idSchema,
    productTitle: z.string().trim().min(1).max(255),
    /** The values of the changed fields when the AI proposed them, for the diff preview. */
    current: productDetailsFieldsSchema,
    changes: productDetailsFieldsSchema,
    reason: z.string().trim().max(APPROVAL_NOTE_MAX_LENGTH).nullable(),
  })
  .superRefine((action, ctx) => {
    const changed = Object.keys(action.changes);
    if (changed.length === 0) {
      ctx.addIssue({ code: "custom", path: ["changes"], message: "At least one field must change." });
    }
    for (const field of changed) {
      if (!(field in action.current)) {
        ctx.addIssue({
          code: "custom",
          path: ["current", field],
          message: "Every changed field needs its current value.",
        });
      }
    }
  });

export const approvalActionSchema = z.discriminatedUnion("kind", [
  confirmAiDraftActionSchema,
  stockUpdateActionSchema,
  bookShipmentActionSchema,
  cancelShipmentActionSchema,
  priceUpdateActionSchema,
  productUpdateActionSchema,
]);

export type ApprovalAction = z.infer<typeof approvalActionSchema>;

/** The record an approved action changes. */
export function approvalEntityOf(action: ApprovalAction): {
  type: ApprovalEntityType;
  id: string;
} {
  if (action.kind === "stock.update" || action.kind === "product.update_price") {
    return { type: "product_variant", id: action.variantId };
  }
  if (action.kind === "product.update_product") return { type: "product", id: action.productId };
  return { type: "order", id: action.orderId };
}

// ---------------------------------------------------------------------------
// The rule: does this action need a human?
// ---------------------------------------------------------------------------

export interface ApprovalContext {
  requestedBy: ApprovalRequester;
  /** The workspace's sales agent setting. Only read for `order.confirm_ai_draft`. */
  autoConfirmOrders?: boolean;
  /** The order's customer tags (`deriveCustomerTags`). Only read for courier actions. */
  customerTags?: readonly z.infer<typeof customerTagSchema>[];
}

export interface ApprovalRequirement {
  required: boolean;
  /** Empty when `required` is false. */
  reasons: ApprovalReason[];
}

const isAi = (requester: ApprovalRequester) =>
  requester === "ai_copilot" || requester === "ai_sales_agent";

/**
 * Decide whether an action must wait for a seller.
 *
 * - A seller's own action never waits.
 * - The AI confirming an order waits, unless it is the sales agent and the
 *   seller turned on auto-confirm. The copilot only ever drafts, so it always waits.
 * - The AI changing stock always waits.
 * - Booking a courier waits when it is cash on delivery and the total is high
 *   or the customer is flagged or has returned orders before. Prepaid does not wait.
 * - Cancelling a booked shipment always waits.
 * - The AI changing a price or a product's details always waits (FR-08, FR-18).
 *   Automation (for example a store import) does not: it is not the AI deciding.
 */
export function approvalRequirement(
  action: ApprovalAction,
  context: ApprovalContext,
): ApprovalRequirement {
  if (context.requestedBy === "seller") return { required: false, reasons: [] };

  const reasons: ApprovalReason[] = [];

  switch (action.kind) {
    case "order.confirm_ai_draft": {
      const autoConfirmed =
        context.requestedBy === "ai_sales_agent" && context.autoConfirmOrders === true;
      if (isAi(context.requestedBy) && !autoConfirmed) reasons.push("ai_confirms_order");
      break;
    }
    case "stock.update": {
      if (isAi(context.requestedBy)) reasons.push("ai_changes_stock");
      break;
    }
    case "courier.book_shipment": {
      if (action.paymentMethod !== "cod") break;
      const tags = context.customerTags ?? [];
      if (action.orderTotal.amountMinor >= COD_HIGH_VALUE_THRESHOLD_MINOR) {
        reasons.push("cod_high_value");
      }
      if (tags.includes("flagged")) reasons.push("customer_flagged");
      if (tags.includes("has_returns")) reasons.push("customer_has_returns");
      break;
    }
    case "courier.cancel_shipment": {
      reasons.push("cancels_booked_shipment");
      break;
    }
    case "product.update_price": {
      if (isAi(context.requestedBy)) reasons.push("ai_changes_price");
      break;
    }
    case "product.update_product": {
      if (isAi(context.requestedBy)) reasons.push("ai_changes_product");
      break;
    }
  }

  return { required: reasons.length > 0, reasons };
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

type ApprovalTransitionRules = {
  readonly [From in ApprovalStatus]: {
    readonly [To in ApprovalStatus]?: readonly ApprovalActor[];
  };
};

/**
 * Closed transition map: `from -> to -> actors allowed to make that move`.
 *
 * - Only a seller approves or rejects. The AI has no actor value here, so it
 *   can never decide its own request.
 * - `system` expires a request nobody decided in time, and runs an approved
 *   one, recording `executed` or `failed` (for example, stock already gone).
 * - `rejected`, `expired`, `executed` and `failed` are final.
 */
export const APPROVAL_STATUS_TRANSITIONS = {
  pending: {
    approved: ["seller"],
    rejected: ["seller"],
    expired: ["system"],
  },
  approved: {
    executed: ["system"],
    failed: ["system"],
  },
  rejected: {},
  expired: {},
  executed: {},
  failed: {},
} as const satisfies ApprovalTransitionRules;

/** Flat `from -> to` edges for the database trigger, which cannot see actors. */
export const APPROVAL_TRANSITION_EDGES: readonly (readonly [ApprovalStatus, ApprovalStatus])[] =
  approvalStatusValues.flatMap((from) =>
    Object.keys(APPROVAL_STATUS_TRANSITIONS[from]).map(
      (to) => [from, to as ApprovalStatus] as const,
    ),
  );

export function canTransitionApproval(
  from: ApprovalStatus,
  to: ApprovalStatus,
  actor: ApprovalActor,
): boolean {
  if (from === to) return false;
  const rules = APPROVAL_STATUS_TRANSITIONS[from] as ApprovalTransitionRules[ApprovalStatus];
  const actors = rules[to];
  return actors !== undefined && actors.includes(actor);
}

export function assertApprovalTransition(
  from: ApprovalStatus,
  to: ApprovalStatus,
  actor: ApprovalActor,
): void {
  if (!canTransitionApproval(from, to, actor)) {
    throw new Error(`Illegal approval transition by ${actor}: ${from} → ${to}`);
  }
}

/** `createdAt + APPROVAL_TTL_HOURS`, as an ISO string. */
export function approvalExpiresAt(createdAt: string): string {
  return new Date(Date.parse(createdAt) + APPROVAL_TTL_HOURS * 3_600_000).toISOString();
}

/** A pending request past its expiry may no longer be approved. */
export function isApprovalExpired(
  request: { status: ApprovalStatus; expiresAt: string },
  now: Date,
): boolean {
  return request.status === "pending" && now.getTime() >= Date.parse(request.expiresAt);
}

// ---------------------------------------------------------------------------
// Request and decision shapes
// ---------------------------------------------------------------------------

/** One approval request, as T-092 stores it and T-093 returns it. */
export const approvalRequestSchema = z
  .object({
    id: idSchema,
    workspaceId: idSchema,
    sellerId: idSchema,
    requestedBy: approvalRequesterSchema.exclude(["seller"]),
    action: approvalActionSchema,
    entityType: approvalEntityTypeSchema,
    entityId: idSchema,
    reasons: z.array(approvalReasonSchema).min(1),
    status: approvalStatusSchema,
    reviewerId: idSchema.nullable(),
    reviewerNote: z.string().trim().max(APPROVAL_NOTE_MAX_LENGTH).nullable(),
    failureReason: z.string().trim().max(APPROVAL_NOTE_MAX_LENGTH).nullable(),
    createdAt: isoDateTimeSchema,
    expiresAt: isoDateTimeSchema,
    decidedAt: isoDateTimeSchema.nullable(),
    executedAt: isoDateTimeSchema.nullable(),
  })
  .superRefine((request, ctx) => {
    const entity = approvalEntityOf(request.action);
    if (request.entityType !== entity.type || request.entityId !== entity.id) {
      ctx.addIssue({
        code: "custom",
        path: ["entityId"],
        message: "The entity must be the one the action changes.",
      });
    }

    const decided = request.status !== "pending" && request.status !== "expired";
    if (decided !== (request.reviewerId !== null && request.decidedAt !== null)) {
      ctx.addIssue({
        code: "custom",
        path: ["reviewerId"],
        message: "A reviewer and decision time are set exactly when a seller decided.",
      });
    }

    if ((request.status === "executed") !== (request.executedAt !== null)) {
      ctx.addIssue({
        code: "custom",
        path: ["executedAt"],
        message: "executedAt is set exactly when the action ran.",
      });
    }

    if ((request.status === "failed") !== (request.failureReason !== null)) {
      ctx.addIssue({
        code: "custom",
        path: ["failureReason"],
        message: "failureReason is set exactly when the action failed.",
      });
    }
  });

export type ApprovalRequest = z.infer<typeof approvalRequestSchema>;

/** What the AI or automation sends to queue an action (T-093 `create`). */
export const createApprovalRequestInputSchema = z.object({
  workspaceId: idSchema,
  requestedBy: approvalRequesterSchema.exclude(["seller"]),
  action: approvalActionSchema,
});

export type CreateApprovalRequestInput = z.input<typeof createApprovalRequestInputSchema>;

/** The seller's decision (T-093 `approve` / `reject`). */
export const approvalDecisionInputSchema = z.object({
  workspaceId: idSchema,
  decision: z.enum(["approve", "reject"]),
  note: z.string().trim().max(APPROVAL_NOTE_MAX_LENGTH).optional(),
});

export type ApprovalDecisionInput = z.input<typeof approvalDecisionInputSchema>;
export type ParsedApprovalDecisionInput = z.output<typeof approvalDecisionInputSchema>;
export type ParsedCreateApprovalRequestInput = z.output<typeof createApprovalRequestInputSchema>;

// ---------------------------------------------------------------------------
// API shapes (T-093)
// ---------------------------------------------------------------------------

/** `GET /approvals`: a workspace's requests, newest first. */
export const approvalSearchQuerySchema = z.object({
  workspaceId: idSchema,
  /** Only these statuses, e.g. `["pending"]` for the queue. All when absent. */
  statuses: z.array(approvalStatusSchema).min(1).max(approvalStatusValues.length).optional(),
  limit: z.int().min(1).max(100).default(25),
  cursor: z.string().trim().min(1).max(500).optional(),
});

export type ApprovalSearchQuery = z.input<typeof approvalSearchQuerySchema>;
export type ParsedApprovalSearchQuery = z.output<typeof approvalSearchQuerySchema>;

/** Body of the workspace-scoped system calls (`expire`, `execute`). */
export const approvalWorkspaceInputSchema = z.object({
  workspaceId: idSchema,
});

/**
 * What happened when the system tried to run an approved action.
 *
 * - `executed`: it ran. The request is now `executed`.
 * - `failed`: it was tried and could not run. The request is now `failed`
 *   and `message` says why (for example, the stock is already gone).
 * - `not_run`: running this kind of action automatically isn't connected
 *   yet. The request stays `approved` and `message` tells the seller to do
 *   it by hand. Nothing was changed.
 */
export const approvalExecutionOutcomeValues = ["executed", "failed", "not_run"] as const;
export const approvalExecutionOutcomeSchema = z.enum(approvalExecutionOutcomeValues);
export type ApprovalExecutionOutcome = z.infer<typeof approvalExecutionOutcomeSchema>;

export const approvalExecutionSchema = z.object({
  outcome: approvalExecutionOutcomeSchema,
  message: z.string().trim().min(1).max(APPROVAL_NOTE_MAX_LENGTH).nullable(),
});

export type ApprovalExecution = z.infer<typeof approvalExecutionSchema>;

/**
 * Response of a decision or an execute call: the request as it is now, and
 * what running it did. `execution` is null when nothing was run (a rejection).
 */
export const approvalDecisionResultSchema = z.object({
  request: approvalRequestSchema,
  execution: approvalExecutionSchema.nullable(),
});

export type ApprovalDecisionResult = z.infer<typeof approvalDecisionResultSchema>;

// ---------------------------------------------------------------------------
// Diff preview (T-094)
// ---------------------------------------------------------------------------

export interface ApprovalDiffLine {
  field: string;
  before: string;
  after: string;
}

/** `Rs 4,200` or `Rs 4,200.50` from PKR minor units. Fixed format, independent of the machine's locale. */
export function formatRupees(amountMinor: number): string {
  const rupees = Math.trunc(Math.abs(amountMinor) / 100);
  const paisa = Math.abs(amountMinor) % 100;
  const grouped = String(rupees).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const sign = amountMinor < 0 ? "-" : "";
  return `${sign}Rs ${grouped}${paisa === 0 ? "" : `.${String(paisa).padStart(2, "0")}`}`;
}

/**
 * The product fields an edit can change, in the order they are shown. The
 * stored action is jsonb, which does not keep key order, so never rely on it.
 */
export const PRODUCT_DETAIL_FIELDS = ["title", "description", "status", "tags"] as const;
export type ProductDetailField = (typeof PRODUCT_DETAIL_FIELDS)[number];

/** The fields a product edit changes, always in `PRODUCT_DETAIL_FIELDS` order. */
export function changedProductFields(changes: z.infer<typeof productDetailsFieldsSchema>): ProductDetailField[] {
  return PRODUCT_DETAIL_FIELDS.filter((field) => field in changes);
}

const PRODUCT_FIELD_LABELS = {
  title: "Title",
  description: "Description",
  status: "Status",
  tags: "Tags",
} as const;

function showProductField(value: string | string[] | null | undefined): string {
  if (value === null || value === undefined || value === "") return "(empty)";
  if (Array.isArray(value)) return value.length === 0 ? "(none)" : value.join(", ");
  return value;
}

/** Before/after lines for the queue's diff preview, as plain text. */
export function approvalDiff(action: ApprovalAction): ApprovalDiffLine[] {
  switch (action.kind) {
    case "order.confirm_ai_draft":
      return [
        { field: "Order status", before: "draft", after: "confirmed" },
        { field: "Stock", before: "not reserved", after: `${action.itemCount} item(s) deducted` },
      ];
    case "stock.update":
      return [
        {
          field: `${action.productTitle} on hand`,
          before: String(action.currentQuantity),
          after: String(action.proposedQuantity),
        },
      ];
    case "courier.book_shipment":
      return [{ field: "Shipment", before: "not booked", after: `booked with ${action.courier}` }];
    case "courier.cancel_shipment":
      return [
        {
          field: "Shipment",
          before: `booked with ${action.courier} (${action.trackingNumber})`,
          after: "cancelled",
        },
      ];
    case "product.update_price": {
      const name = action.variantTitle ? `${action.productTitle} (${action.variantTitle})` : action.productTitle;
      const lines: ApprovalDiffLine[] = [
        {
          field: `${name} price`,
          before: formatRupees(action.currentPrice.amountMinor),
          after: formatRupees(action.proposedPrice.amountMinor),
        },
      ];
      if (action.proposedCompareAtPrice) {
        lines.push({
          field: `${name} compare-at price`,
          before: "unchanged",
          after: formatRupees(action.proposedCompareAtPrice.amountMinor),
        });
      }
      return lines;
    }
    case "product.update_product":
      return changedProductFields(action.changes).map((field) => ({
        field: `${action.productTitle} ${PRODUCT_FIELD_LABELS[field].toLowerCase()}`,
        before: showProductField(action.current[field]),
        after: showProductField(action.changes[field]),
      }));
  }
}
