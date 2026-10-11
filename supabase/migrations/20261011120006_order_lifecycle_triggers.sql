-- The order lifecycle, enforced where it cannot be skipped.
--
-- The order contract states rules that span rows and tables: an order starts as
-- a draft, may only move along the transition table, is frozen once confirmed,
-- always adds up, and leaves a history entry every time its status changes. A
-- check constraint cannot see another row, so these are triggers.
--
-- They are in the database rather than only in the API for the reason the
-- inventory work made concrete: the API is one writer among several. The
-- copilot runs SQL the model wrote, and a sync job never touches Zod. Stock
-- movements are written by whichever code changes stock, and every path that
-- forgot left a gap in the history. Here no path can forget.
--
-- Each refusal raises a stable token as its message, so the API can turn it
-- into a specific error without pattern-matching a sentence:
--   order_must_start_as_draft   an order was inserted in another status
--   order_illegal_transition    the status change is not in the transition table
--   order_has_no_items          confirming an order with no lines
--   order_items_frozen          changing the lines of an order that is not a draft
--   order_too_many_items        more than 200 lines
--   order_not_found             a line for an order the caller cannot see
--
-- NOT HERE: stock. Confirming an order is the stock event, and reserving or
-- deducting it belongs to the order confirmation service, in one transaction
-- with adjust_stock's guards. These triggers only keep the order itself honest.

-- 1. orders: status rules, stamps, and the derived subtotal -------------------

create function public.orders_enforce_lifecycle()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    -- Confirming is the stock event. An order born confirmed would skip it, and
    -- its history would have no draft entry to start from.
    if new.status <> 'draft' then
      raise exception 'order_must_start_as_draft'
        using detail = new.status::text;
    end if;

    -- A new order has no lines yet.
    new.subtotal_amount_minor := 0;
    return new;
  end if;

  if new.status is distinct from old.status then
    if not public.order_status_transition_allowed(old.status, new.status) then
      raise exception 'order_illegal_transition'
        using detail = old.status::text || ' -> ' || new.status::text;
    end if;

    if new.status = 'confirmed' then
      if not exists (select 1 from public.order_items i where i.order_id = new.id) then
        raise exception 'order_has_no_items';
      end if;
      -- A supplied value is kept, so an order synced from a store can carry the
      -- time it was really confirmed there.
      new.confirmed_at := coalesce(new.confirmed_at, now());
    elsif new.status = 'cancelled' then
      new.cancelled_at := coalesce(new.cancelled_at, now());
    end if;
  elsif old.status <> 'draft' then
    -- The stamps record when a transition happened. Once written they are not
    -- adjusted by an ordinary edit. (A draft is left alone so the table's own
    -- check can refuse a draft carrying confirmed_at, rather than hiding it.)
    new.confirmed_at := old.confirmed_at;
    new.cancelled_at := old.cancelled_at;
  end if;

  -- Derived data is derived. Whatever the caller wrote, the subtotal is the sum
  -- of the lines - so it cannot disagree with them.
  new.subtotal_amount_minor := coalesce(
    (select sum(i.line_total_amount_minor) from public.order_items i where i.order_id = new.id),
    0
  );

  return new;
end;
$$;

comment on function public.orders_enforce_lifecycle() is
  'Trigger function. Orders start as drafts, move only along the transition table, and carry a subtotal equal to their lines.';

create trigger orders_enforce_lifecycle
  before insert or update on public.orders
  for each row
  execute function public.orders_enforce_lifecycle();

-- 2. orders: write the status history -----------------------------------------

-- SECURITY DEFINER, deliberately, and the only function here that is. Sellers
-- have no INSERT privilege on order_status_history - that is what stops them
-- inventing history - so the row has to be written with the owner's rights.
-- It is safe because the function takes nothing from the caller: every value
-- comes from the order row the trigger fired on, which has already passed the
-- caller's own RLS policies to be inserted or updated at all.
--
-- auth.uid() reads the request's JWT claims, not the current role, so it still
-- names the real caller here.
--
-- The optional note comes from a transaction-local setting, because a trigger
-- has no parameters. A caller that wants a note on the transition sets it first:
--
--   select set_config('pakcommerce.order_status_note', 'Customer changed her mind', true);
--   update public.orders set status = 'cancelled' where id = ...;
--
-- The third argument (true) scopes it to the transaction. It is cleared after
-- one use so it cannot leak onto a second transition in the same transaction.
create function public.orders_record_status_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  transition_note text := nullif(btrim(current_setting('pakcommerce.order_status_note', true)), '');
begin
  insert into public.order_status_history (
    order_id, workspace_id, seller_id, from_status, to_status, performed_by, note
  )
  values (
    new.id,
    new.workspace_id,
    new.seller_id,
    case when tg_op = 'INSERT' then null else old.status end,
    new.status,
    (select auth.uid()),
    left(transition_note, 500)
  );

  if transition_note is not null then
    perform set_config('pakcommerce.order_status_note', '', true);
  end if;

  return null;
end;
$$;

comment on function public.orders_record_status_history() is
  'Trigger function. Appends an order_status_history entry when an order is created or its status changes.';

revoke execute on function public.orders_record_status_history() from public, anon, authenticated;

create trigger orders_record_status_history_on_insert
  after insert on public.orders
  for each row
  execute function public.orders_record_status_history();

create trigger orders_record_status_history_on_update
  after update of status on public.orders
  for each row
  when (old.status is distinct from new.status)
  execute function public.orders_record_status_history();

-- 3. order_items: only a draft's lines may change ------------------------------

create function public.order_items_guard_draft()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  target_order_id uuid := case when tg_op = 'DELETE' then old.order_id else new.order_id end;
  parent_status public.order_status;
begin
  -- Locks the order, so a line cannot slip in while the order is being
  -- confirmed in another transaction.
  select o.status into parent_status
  from public.orders o
  where o.id = target_order_id
  for update;

  if not found then
    -- On DELETE this is the order itself being removed: its row is already
    -- gone and these lines are going with it. Nothing to protect.
    if tg_op = 'DELETE' then
      return old;
    end if;
    -- Otherwise the caller named an order they cannot see.
    raise exception 'order_not_found'
      using errcode = 'no_data_found';
  end if;

  -- What was confirmed is what stock is taken for. Editing the lines afterwards
  -- would leave the order and the stock telling different stories; a change
  -- after confirmation is a cancellation or a return, not an edit.
  if parent_status <> 'draft' then
    raise exception 'order_items_frozen'
      using detail = parent_status::text;
  end if;

  if tg_op = 'INSERT'
     and (select count(*) from public.order_items i where i.order_id = new.order_id) >= 200 then
    raise exception 'order_too_many_items'
      using detail = '200';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  return new;
end;
$$;

comment on function public.order_items_guard_draft() is
  'Trigger function. Order lines may only be added, changed or removed while the order is a draft.';

create trigger order_items_guard_draft
  before insert or update or delete on public.order_items
  for each row
  execute function public.order_items_guard_draft();

-- 4. order_items: keep the order's subtotal in step ----------------------------

-- Touching the order is enough: orders_enforce_lifecycle recomputes the
-- subtotal from the lines on every update. Runs as the caller, whose own RLS
-- policy already allows updating this order. When the order itself is being
-- deleted the update simply finds no row.
create function public.order_items_sync_order_subtotal()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.orders
  set subtotal_amount_minor = subtotal_amount_minor
  where id = case when tg_op = 'DELETE' then old.order_id else new.order_id end;

  return null;
end;
$$;

comment on function public.order_items_sync_order_subtotal() is
  'Trigger function. Makes the parent order recompute its subtotal after its lines change.';

create trigger order_items_sync_order_subtotal
  after insert or update or delete on public.order_items
  for each row
  execute function public.order_items_sync_order_subtotal();

-- Trigger functions are never called directly; nobody needs EXECUTE on them.
revoke execute on function public.orders_enforce_lifecycle() from public, anon, authenticated;
revoke execute on function public.order_items_guard_draft() from public, anon, authenticated;
revoke execute on function public.order_items_sync_order_subtotal() from public, anon, authenticated;
