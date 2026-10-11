-- Access control for orders: table privileges and RLS policies.
--
-- Same model as the product catalogue (see 20260818100007): a seller is
-- auth.uid(), every row carries seller_id, and the policy compares the two.
-- auth.uid() is wrapped in a scalar subselect so Postgres evaluates it once per
-- query rather than once per row.
--
-- Privileges first, then policies. A policy decides WHICH rows a role may
-- touch; a grant decides whether it may touch the table at all. Supabase grants
-- every new table to anon and authenticated by default, so what a role must not
-- have is REVOKED explicitly - staying silent is not the same as granting
-- nothing.
--
-- What each table allows a seller:
--
--   orders                 read, create, update. NOT delete: an order is retired
--                          by cancelling it. A deleted order takes the
--                          customer's record and its whole history with it.
--   order_items            read, create, update, delete - the lines of a draft
--                          are editable. A trigger refuses all three once the
--                          order is no longer a draft.
--   order_status_history   read only. Entries are written by trigger when a
--                          status really changes; a row a seller could insert
--                          is a row a seller could invent.

revoke all on public.orders from anon;
revoke all on public.order_items from anon;
revoke all on public.order_status_history from anon;

revoke all on public.orders from authenticated;
revoke all on public.order_items from authenticated;
revoke all on public.order_status_history from authenticated;

grant select, insert, update on public.orders to authenticated;
grant select, insert, update, delete on public.order_items to authenticated;
grant select on public.order_status_history to authenticated;

grant select, insert, update, delete on public.orders to service_role;
grant select, insert, update, delete on public.order_items to service_role;
grant select, insert, delete on public.order_status_history to service_role;

alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_status_history enable row level security;

-- orders ----------------------------------------------------------------------

create policy orders_select_own
  on public.orders for select to authenticated
  using (seller_id = (select auth.uid()));

create policy orders_insert_own
  on public.orders for insert to authenticated
  with check (seller_id = (select auth.uid()));

-- USING decides which rows may be updated; WITH CHECK decides what they may
-- become. Both are needed, or a seller could reassign an order to someone else.
create policy orders_update_own
  on public.orders for update to authenticated
  using (seller_id = (select auth.uid()))
  with check (seller_id = (select auth.uid()));

-- No delete policy, and no DELETE privilege either: two independent barriers.

-- order_items -----------------------------------------------------------------

create policy order_items_select_own
  on public.order_items for select to authenticated
  using (seller_id = (select auth.uid()));

create policy order_items_insert_own
  on public.order_items for insert to authenticated
  with check (seller_id = (select auth.uid()));

create policy order_items_update_own
  on public.order_items for update to authenticated
  using (seller_id = (select auth.uid()))
  with check (seller_id = (select auth.uid()));

create policy order_items_delete_own
  on public.order_items for delete to authenticated
  using (seller_id = (select auth.uid()));

-- order_status_history --------------------------------------------------------

create policy order_status_history_select_own
  on public.order_status_history for select to authenticated
  using (seller_id = (select auth.uid()));

-- No insert, update or delete policy. The lifecycle trigger writes entries with
-- the table owner's rights.
