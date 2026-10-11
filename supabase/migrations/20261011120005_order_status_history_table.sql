-- The order_status_history table: one row per change of an order's status.
--
-- Mirrors orderStatusHistorySchema in packages/shared/src/orders/index.ts.
--
-- orders.status says where an order is now. This table says how it got there:
-- every status it has held, who moved it, and when. It is the audit trail
-- behind "important actions should be traceable" (docs/PROJECT_CONTEXT.md).
--
-- WRITTEN BY THE DATABASE, NOT BY CALLERS. The lifecycle trigger in the next
-- migration inserts a row here whenever an order is created or its status
-- changes. No application code writes to this table, and sellers have no INSERT
-- privilege on it. Two things follow:
--   - history cannot be skipped. Stock movements are written by the code that
--     changes stock, so every writer that forgets leaves a gap; here there is
--     no writer to forget.
--   - history cannot be invented. A row a seller could insert is a row a seller
--     could make up.
--
-- APPEND-ONLY, like stock_movements, and enforced the same way: no UPDATE or
-- DELETE privilege for sellers, and a trigger that refuses UPDATE for every
-- role including the ones that bypass grants and RLS.

create table public.order_status_history (
  id uuid primary key default gen_random_uuid(),

  order_id uuid not null,
  workspace_id uuid not null,
  seller_id uuid not null,

  -- Null only on the first entry, when the order is created.
  from_status public.order_status,
  to_status public.order_status not null,

  -- The signed-in user who made the change. Null when there was none: a sync
  -- job or other server-side work acting with the service role.
  --
  -- DEFERRED for the same reason as the variant key on order_items: deleting an
  -- account cascades through its workspace to these rows, and a non-deferred
  -- check on this column fires before that cascade has run.
  performed_by uuid references auth.users (id) deferrable initially deferred,

  note text,

  -- clock_timestamp(), not now(). now() is frozen at the start of the
  -- transaction, so an order created and confirmed together would have two
  -- entries with one timestamp and their order would be lost.
  created_at timestamptz not null default clock_timestamp(),

  -- No updated_at: a row that cannot change has no use for one.

  constraint order_status_history_order_fkey
    foreign key (order_id, workspace_id, seller_id)
    references public.orders (id, workspace_id, seller_id)
    on delete cascade,

  constraint order_status_history_note_max_length
    check (note is null or char_length(note) <= 500),

  -- Every entry describes a move the lifecycle allows. The first entry has no
  -- "from" and must create a draft, because orders start as drafts.
  constraint order_status_history_legal_transition
    check (
      (from_status is null and to_status = 'draft')
      or (
        from_status is not null
        and public.order_status_transition_allowed(from_status, to_status)
      )
    )
);

-- "The timeline of this order, oldest first."
create index order_status_history_order_created_idx
  on public.order_status_history (order_id, created_at);
create index order_status_history_workspace_created_idx
  on public.order_status_history (workspace_id, created_at desc);
create index order_status_history_seller_id_idx on public.order_status_history (seller_id);

create function public.reject_order_status_history_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'order_status_history is append-only: a status change is recorded as a new entry, never by editing one'
    using errcode = 'restrict_violation';
end;
$$;

comment on function public.reject_order_status_history_update() is
  'Trigger function. Refuses any UPDATE on order_status_history, for every role.';

-- A trigger function is never called directly; nobody needs EXECUTE on it.
revoke execute on function public.reject_order_status_history_update() from public, anon, authenticated;

-- UPDATE only. A DELETE trigger would also block the workspace cascade; clients
-- are kept from deleting by having no DELETE privilege at all.
create trigger order_status_history_reject_update
  before update on public.order_status_history
  for each row
  execute function public.reject_order_status_history_update();

comment on table public.order_status_history is
  'Append-only timeline of an order''s status. Written by trigger when the status changes; never edited or deleted.';
comment on column public.order_status_history.performed_by is
  'The authenticated user who made the change, from auth.uid(). Null for server-side work with no user.';
