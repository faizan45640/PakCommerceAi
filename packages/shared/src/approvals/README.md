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
| `product.update_price` | A variant's selling price (and optional compare-at price) changes | The AI asks: **always** (FR-08, FR-18) |
| `product.update_product` | A product's title, description, status or tags change | The AI asks: **always** (FR-08, FR-18) |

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
| `ai_changes_price` | The AI wants to change a price |
| `ai_changes_product` | The AI wants to change a product's details |

Price and product changes from automation (`system`, for example a store
import) do not wait: the queue guards AI decisions, not data the seller's own
store sends in.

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
    (`approvalEntityOf`): the order; the product variant for stock and price;
    the product for details.
  - `product.update_product` carries `current` and `changes`
    (`productDetailsFieldsSchema`: title, description, status, tags). At
    least one field changes, and each changed field has its current value.
  - `reviewerId` and `decidedAt` are set exactly when a seller decided.
    `executedAt` is set only on `executed`, and `failureReason` only on `failed`.
- `createApprovalRequestInputSchema`: `workspaceId, requestedBy, action`. The
  server works out the reasons and the expiry.
- `approvalDecisionInputSchema`: `workspaceId, decision (approve | reject),
  note?` (max 500 characters).
- `approvalDiff(action)`: before/after lines for the queue's diff preview.
  Prices are shown with `formatRupees` (`Rs 4,200`).

## Storage (T-092)

`approval_requests` stores one row per request, column for column with
`approvalRequestSchema` (snake_case), plus `action_kind` copied out of
`action` so it can be indexed. The database enforces the contract itself,
not just the API:

| Rule | Where |
|---|---|
| Value lists (`approval_action_kind`, `approval_reason`, `approval_status`, `approval_actor`, `approval_entity_type`) | enums in `20261220150000_approval_enums.sql` |
| `approval_requester` has no `seller`: a seller's own action never creates a request | same enum file |
| Transition map, actors included | `is_allowed_approval_status_transition(from, to, actor)` |
| Created `pending`, for an entity in the same workspace; `action.kind` and the entity match `approvalEntityOf` | insert trigger and checks in `20261220150100_approval_requests_table.sql` |
| Action, entity, reasons, requester and times never change after creation | update trigger |
| Who is acting: the `authenticated` role is the seller; `service_role` (the API server) is the system | update trigger |
| `reviewer_id` and `decided_at` come from `auth.uid()` and `now()`, never from the client | update trigger |
| No approving after `expires_at`; no expiring before it; 24 h deadline for seller-session inserts | update and insert triggers |
| Sellers read, create and decide only their own shop's requests; nobody deletes one | `20261220150200_approval_requests_rls.sql` |
| Rafiq's `mutateDatabase` cannot write here, so the AI cannot approve its own request | `20261220150300_copilot_cannot_touch_approvals.sql` |

Storage checks the parts of `action` it can (an object whose `kind` matches
and names the entity); the API validates the rest with
`approvalActionSchema` before inserting. Tests:
`packages/integrations/src/supabase/approvals-schema.itest.ts` (contract
conformance and lifecycle) and `approvals-rls.itest.ts` (access).

## Today vs. this contract

- The WhatsApp agent's `waiting_approval` conversations and
  `POST /api/v1/conversations/:id/order-approval` are the current form of
  `order.confirm_ai_draft`. They stay until T-093 records them as requests.
- Rafiq's write tools map onto this contract, so none of them can skip
  approval (FR-08, FR-18): `updateProductStock` → `stock.update`,
  `updateProductPrice` (`update-price.ts`) → `product.update_price`,
  `updateProductDetails` (`update-product.ts`) → `product.update_product`.
  Until T-093 lands they keep their in-chat Approve/Deny (`needsApproval`).
  Generic SQL writes (`mutateDatabase`) stay chat-approved only.
- No courier integration exists yet. The courier kinds fix the rules now, so
  the courier engine queues through the same path when it is built.
