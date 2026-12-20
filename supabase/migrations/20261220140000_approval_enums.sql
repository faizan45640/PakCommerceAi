-- Enum types for human approval requests (T-092).
--
-- Values mirror packages/shared/src/approvals/index.ts (the T-091 contract)
-- exactly. approvals-schema.itest.ts asserts they stay in step, so a value
-- added on one side only fails a test instead of an insert in production.
--
-- Separate migration from the table so that adding a value later (which needs
-- its own ALTER TYPE) has an obvious home.

-- approvalActionKindValues
create type public.approval_action_kind as enum (
  'order.confirm_ai_draft',
  'stock.update',
  'courier.book_shipment',
  'courier.cancel_shipment',
  'product.update_price',
  'product.update_product'
);

-- approvalRequesterValues without 'seller': a seller's own action runs
-- directly and never creates a request, so storage refuses it outright.
create type public.approval_requester as enum (
  'ai_copilot',
  'ai_sales_agent',
  'system'
);

-- approvalReasonValues
create type public.approval_reason as enum (
  'ai_confirms_order',
  'ai_changes_stock',
  'cod_high_value',
  'customer_flagged',
  'customer_has_returns',
  'cancels_booked_shipment',
  'ai_changes_price',
  'ai_changes_product'
);

-- approvalStatusValues
create type public.approval_status as enum (
  'pending',
  'approved',
  'rejected',
  'expired',
  'executed',
  'failed'
);

-- approvalActorValues: who may move a request. The AI is deliberately absent.
create type public.approval_actor as enum (
  'seller',
  'system'
);

-- approvalEntityTypeValues
create type public.approval_entity_type as enum (
  'order',
  'product',
  'product_variant'
);

-- Closed transition map from APPROVAL_STATUS_TRANSITIONS in the shared
-- contract, actors included:
--   pending  -> approved | rejected   seller only
--   pending  -> expired               system only
--   approved -> executed | failed     system only
--   rejected, expired, executed, failed are final.
create function public.is_allowed_approval_status_transition(
  from_status public.approval_status,
  to_status public.approval_status,
  actor public.approval_actor
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case from_status
    when 'pending' then
      (to_status in ('approved', 'rejected') and actor = 'seller')
      or (to_status = 'expired' and actor = 'system')
    when 'approved' then
      to_status in ('executed', 'failed') and actor = 'system'
    else false
  end;
$$;

comment on function public.is_allowed_approval_status_transition(
  public.approval_status, public.approval_status, public.approval_actor
) is
  'True when actor may move an approval request from from_status to to_status.';

revoke execute on function public.is_allowed_approval_status_transition(
  public.approval_status, public.approval_status, public.approval_actor
) from public, anon;
grant execute on function public.is_allowed_approval_status_transition(
  public.approval_status, public.approval_status, public.approval_actor
) to authenticated, service_role;
