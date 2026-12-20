-- The approval_requests table (T-092): one row per AI or automation action
-- that is waiting for, or got, a seller's decision.
--
-- Mirrors approvalRequestSchema in packages/shared/src/approvals/index.ts:
--   actor     requested_by (who asked) and reviewer_id (the seller who decided)
--   entity    entity_type + entity_id (the order, product or variant it changes)
--   action    action_kind + action (the full proposed action, as JSON)
--   status    approval_status, moved only along the contract's transition map
--   note      reviewer_note (the seller's), failure_reason (the system's)
--
-- It is the audit trail for human approval, so the database itself enforces
-- the contract rather than trusting the API:
--   1. a request is created pending, for an entity in its own workspace
--   2. what was asked for (action, entity, reasons, times) never changes
--   3. status moves only along the transition map, by the right actor:
--      a signed-in seller approves or rejects; the system expires and executes
--   4. reviewer and decision time come from the session, never from the client
--   5. nobody can delete a request (only a workspace delete cascades)
--
-- Who is acting is read from the database role: `authenticated` is the
-- seller's own session (auth.uid()); anything else (service_role from the API
-- server, or the table owner) is the system.

create table public.approval_requests (
  id uuid primary key default gen_random_uuid(),

  workspace_id uuid not null,
  seller_id uuid not null,

  requested_by public.approval_requester not null,

  action_kind public.approval_action_kind not null,
  -- The full proposed action (approvalActionSchema), validated by the API
  -- with Zod before insert. Storage checks the parts it can: it is an
  -- object, its kind matches action_kind, and it names entity_id.
  action jsonb not null,

  -- Polymorphic on purpose: no single foreign key can point at three tables,
  -- and the audit row must outlive a deleted draft order. The insert trigger
  -- checks the entity exists in the same workspace when the request is made.
  entity_type public.approval_entity_type not null,
  entity_id uuid not null,

  reasons public.approval_reason[] not null,

  status public.approval_status not null default 'pending',

  reviewer_id uuid references auth.users (id),
  reviewer_note text,
  failure_reason text,

  created_at timestamptz not null default now(),
  -- APPROVAL_TTL_HOURS = 24 in the contract.
  expires_at timestamptz not null default (now() + interval '24 hours'),
  decided_at timestamptz,
  executed_at timestamptz,

  constraint approval_requests_workspace_seller_fkey
    foreign key (workspace_id, seller_id)
    references public.workspaces (id, seller_id)
    on delete cascade,

  constraint approval_requests_action_is_object
    check (jsonb_typeof(action) = 'object'),

  constraint approval_requests_action_kind_matches
    check (action ->> 'kind' = action_kind::text),

  -- approvalEntityOf() in the contract.
  constraint approval_requests_entity_matches_action check (
    entity_type = case action_kind
      when 'stock.update' then 'product_variant'::public.approval_entity_type
      when 'product.update_price' then 'product_variant'::public.approval_entity_type
      when 'product.update_product' then 'product'::public.approval_entity_type
      else 'order'::public.approval_entity_type
    end
    and entity_id::text = lower(
      action ->> case entity_type
        when 'order' then 'orderId'
        when 'product' then 'productId'
        else 'variantId'
      end
    )
  ),

  constraint approval_requests_reasons_present check (
    cardinality(reasons) >= 1 and array_position(reasons, null) is null
  ),

  constraint approval_requests_expiry_after_creation
    check (expires_at > created_at),

  -- A seller decided exactly when the status is one only a seller's approval
  -- or rejection can lead to. Expired requests were never decided.
  constraint approval_requests_reviewer_iff_decided check (
    (status in ('approved', 'rejected', 'executed', 'failed')) = (reviewer_id is not null)
  ),
  constraint approval_requests_decided_at_iff_decided check (
    (status in ('approved', 'rejected', 'executed', 'failed')) = (decided_at is not null)
  ),
  constraint approval_requests_note_only_when_decided check (
    reviewer_note is null or status in ('approved', 'rejected', 'executed', 'failed')
  ),
  constraint approval_requests_executed_at_iff_executed check (
    (status = 'executed') = (executed_at is not null)
  ),
  constraint approval_requests_failure_reason_iff_failed check (
    (status = 'failed') = (failure_reason is not null)
  ),

  -- APPROVAL_NOTE_MAX_LENGTH = 500 in the contract.
  constraint approval_requests_reviewer_note_length
    check (reviewer_note is null or char_length(reviewer_note) <= 500),
  constraint approval_requests_failure_reason_length
    check (failure_reason is null or char_length(btrim(failure_reason)) between 1 and 500)
);

-- The queue page: a workspace's pending requests, newest first.
create index approval_requests_pending_queue_idx
  on public.approval_requests (workspace_id, created_at desc)
  where status = 'pending';
-- History of every request in a workspace.
create index approval_requests_workspace_created_idx
  on public.approval_requests (workspace_id, created_at desc);
-- "Is anything waiting for this order / product / variant?"
create index approval_requests_entity_idx
  on public.approval_requests (entity_type, entity_id);
-- The expiry job: pending requests past their deadline.
create index approval_requests_pending_expiry_idx
  on public.approval_requests (expires_at)
  where status = 'pending';
-- RLS filters on seller_id.
create index approval_requests_seller_id_idx
  on public.approval_requests (seller_id);

-- ---------------------------------------------------------------------------
-- Insert: pending only, entity in the same workspace, server-set times
-- ---------------------------------------------------------------------------

create function public.enforce_approval_request_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  entity_found boolean;
begin
  if new.status <> 'pending' then
    raise exception 'approval requests are created pending, not %', new.status
      using errcode = 'restrict_violation';
  end if;

  -- A seller's session cannot back-date a request or stretch its deadline.
  -- The system (and test fixtures) may set explicit times.
  if current_user = 'authenticated' then
    new.created_at := now();
    new.expires_at := now() + interval '24 hours';
  end if;

  entity_found := case new.entity_type
    when 'order' then exists (
      select 1 from public.orders o
      where o.id = new.entity_id and o.workspace_id = new.workspace_id
    )
    when 'product' then exists (
      select 1 from public.products p
      where p.id = new.entity_id and p.workspace_id = new.workspace_id
    )
    when 'product_variant' then exists (
      select 1 from public.product_variants v
      where v.id = new.entity_id and v.workspace_id = new.workspace_id
    )
    else false
  end;

  if not entity_found then
    raise exception 'approval request entity % % is not in workspace %',
      new.entity_type, new.entity_id, new.workspace_id
      using errcode = 'foreign_key_violation';
  end if;

  return new;
end;
$$;

comment on function public.enforce_approval_request_insert() is
  'Trigger function. New approval requests start pending, for an entity in their own workspace.';

revoke all on function public.enforce_approval_request_insert() from public, anon, authenticated;

create trigger approval_requests_enforce_insert
  before insert on public.approval_requests
  for each row
  execute function public.enforce_approval_request_insert();

-- ---------------------------------------------------------------------------
-- Update: only legal status moves, by the right actor
-- ---------------------------------------------------------------------------

create function public.enforce_approval_request_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  actor public.approval_actor;
begin
  actor := case when current_user = 'authenticated' then 'seller' else 'system' end;

  -- What was asked for is a fact about the past.
  if (
    new.id, new.workspace_id, new.seller_id, new.requested_by, new.action_kind,
    new.action, new.entity_type, new.entity_id, new.reasons, new.created_at, new.expires_at
  ) is distinct from (
    old.id, old.workspace_id, old.seller_id, old.requested_by, old.action_kind,
    old.action, old.entity_type, old.entity_id, old.reasons, old.created_at, old.expires_at
  ) then
    raise exception 'an approval request''s action, entity, reasons and times cannot change'
      using errcode = 'restrict_violation';
  end if;

  if new.status = old.status then
    raise exception 'approval requests change only by moving to a new status (still %)', old.status
      using errcode = 'restrict_violation';
  end if;

  if not public.is_allowed_approval_status_transition(old.status, new.status, actor) then
    raise exception 'illegal approval transition by %: % -> %', actor, old.status, new.status
      using errcode = 'restrict_violation';
  end if;

  if new.status in ('approved', 'rejected') then
    -- The reviewer is whoever is signed in, never a value from the client.
    new.reviewer_id := auth.uid();
    if new.reviewer_id is null then
      raise exception 'a decision needs a signed-in seller'
        using errcode = 'restrict_violation';
    end if;
    new.decided_at := now();

    if new.status = 'approved' and now() >= old.expires_at then
      raise exception 'approval request expired at % and can no longer be approved', old.expires_at
        using errcode = 'restrict_violation';
    end if;
    return new;
  end if;

  -- System moves never touch the seller's decision.
  if (new.reviewer_id, new.reviewer_note, new.decided_at)
    is distinct from (old.reviewer_id, old.reviewer_note, old.decided_at) then
    raise exception 'the system cannot change who decided an approval request or what they wrote'
      using errcode = 'restrict_violation';
  end if;

  if new.status = 'expired' and now() < old.expires_at then
    raise exception 'approval request does not expire until %', old.expires_at
      using errcode = 'restrict_violation';
  end if;

  if new.status = 'executed' then
    new.executed_at := now();
  end if;

  return new;
end;
$$;

comment on function public.enforce_approval_request_update() is
  'Trigger function. Moves approval requests only along the contract transition map, by the right actor.';

revoke all on function public.enforce_approval_request_update() from public, anon, authenticated;

create trigger approval_requests_enforce_update
  before update on public.approval_requests
  for each row
  execute function public.enforce_approval_request_update();

comment on table public.approval_requests is
  'AI and automation actions waiting for, or decided by, a seller. Audit trail: never deleted.';
comment on column public.approval_requests.requested_by is
  'Who asked: the copilot, the WhatsApp sales agent or automation. Never the seller.';
comment on column public.approval_requests.action is
  'The proposed action (approvalActionSchema). action ->> ''kind'' always equals action_kind.';
comment on column public.approval_requests.entity_id is
  'The order, product or variant the action changes. Checked to exist in the workspace on insert.';
comment on column public.approval_requests.reviewer_id is
  'The seller who approved or rejected. Set from auth.uid() by the update trigger.';
comment on column public.approval_requests.failure_reason is
  'Why an approved action could not run. Set exactly when status is failed.';
