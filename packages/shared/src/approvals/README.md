# Approval Contract

Which AI and automation actions must wait for a seller to approve them, what an
approval request carries, and how it moves from pending to done (T-091). T-092
stores requests in `approval_requests`, T-093 serves the API, and T-094 shows
the queue. All three read this contract.

Import from `@pakcommerce/shared/approvals` or the package root.

## Actions that need approval

| Kind | What runs on approve | Needs approval when |
|---|---|---|
| `order.confirm_ai_draft` | The AI's draft order becomes `confirmed`; stock is deducted | The copilot asks: **always**. The sales agent asks: unless the seller turned on **auto-confirm** |
| `stock.update` | A variant's quantity on hand is set to the proposed number | The AI asks: **always** |
| `courier.book_shipment` | The order is booked with a courier | Cash on delivery **and** any of: total ≥ PKR 20,000, customer `flagged`, customer `has_returns`. Prepaid never waits |
| `courier.cancel_shipment` | A booked shipment is cancelled | **Always** (unless the seller does it) |

A **seller's own action never waits**: the queue is only for the AI
(`ai_copilot`, `ai_sales_agent`) and automation (`system`).

`approvalRequirement(action, context)` makes this decision. Do not repeat the
rules elsewhere. It returns every reason that applied:

| Reason | Meaning |
|---|---|
| `ai_confirms_order` | The AI wants to confirm an order |
| `ai_changes_stock` | The AI wants to change stock |
| `cod_high_value` | COD total at or above `COD_HIGH_VALUE_THRESHOLD_MINOR` |
| `customer_flagged` | The customer has a risk note |
| `customer_has_returns` | The customer returned an order before |
| `cancels_booked_shipment` | A booked shipment would be cancelled |

Customer tags come from `deriveCustomerTags` in the customer contract.

## Lifecycle

| From | To | Who |
|---|---|---|
| `pending` | `approved` | seller |
| `pending` | `rejected` | seller |
| `pending` | `expired` | system, `APPROVAL_TTL_HOURS` (24) after creation |
| `approved` | `executed` | system, after the action ran |
| `approved` | `failed` | system, when the action could not run (for example, stock is gone) |

`rejected`, `expired`, `executed` and `failed` are final. **The AI is not an
actor here**, so it can never approve its own request. A pending request past
`expiresAt` cannot be approved (`isApprovalExpired`). The database trigger
enforces `APPROVAL_TRANSITION_EDGES`, and the API enforces who may make each
move (`assertApprovalTransition`).

## Shapes

- `approvalActionSchema`: discriminated on `kind`, carrying what will run, for
  example `variantId, currentQuantity, proposedQuantity` for `stock.update`.
- `approvalRequestSchema`: `id, workspaceId, sellerId, requestedBy, action,
  entityType, entityId, reasons, status, reviewerId, reviewerNote,
  failureReason, createdAt, expiresAt, decidedAt, executedAt`.
  - `entityType`/`entityId` are the record the action changes
    (`approvalEntityOf`): the order, or the product variant for stock.
  - `reviewerId` and `decidedAt` are set exactly when a seller decided.
    `executedAt` is set only on `executed`, and `failureReason` only on `failed`.
- `createApprovalRequestInputSchema`: `workspaceId, requestedBy, action`. The
  server works out the reasons and the expiry.
- `approvalDecisionInputSchema`: `workspaceId, decision (approve | reject),
  note?` (max 500 characters).
- `approvalDiff(action)`: before/after lines for the queue's diff preview.

## Today vs. this contract

- The WhatsApp agent's `waiting_approval` conversations and
  `POST /api/v1/conversations/:id/order-approval` are the current form of
  `order.confirm_ai_draft`. They stay until T-093 records them as requests.
- Rafiq's in-chat Approve/Deny on write tools (`needsApproval`) stays as it is.
  Price, product details and SQL writes are approved in the chat and do not go
  through this queue. Rafiq's `updateProductStock` maps to `stock.update` once
  T-093 lands.
- No courier integration exists yet. The courier kinds fix the rules now, so
  the courier engine queues through the same path when it is built.
