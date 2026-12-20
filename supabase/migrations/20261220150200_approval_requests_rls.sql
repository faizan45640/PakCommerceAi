-- Access control for approval_requests (T-092).
--
-- Same pattern as orders: privileges first, then RLS. Seller identity is
-- auth.uid() (seller_profiles.id IS profiles.id IS auth.users.id).
--
--   authenticated  reads, creates (the copilot runs as the seller) and decides
--                  requests of their own shop. The update trigger only lets
--                  this role approve or reject.
--   service_role   the API server: creates requests for the WhatsApp agent,
--                  expires them and records execution. RLS does not apply.
--   anon           nothing.
--
-- Nobody gets DELETE: approval requests are the audit trail. A workspace
-- delete still removes them through the foreign key cascade.

revoke all on public.approval_requests from anon, authenticated, service_role;
grant select, insert, update on public.approval_requests to authenticated, service_role;

alter table public.approval_requests enable row level security;

create policy approval_requests_select_own
  on public.approval_requests for select to authenticated
  using (seller_id = (select auth.uid()));

create policy approval_requests_insert_own
  on public.approval_requests for insert to authenticated
  with check (seller_id = (select auth.uid()));

create policy approval_requests_update_own
  on public.approval_requests for update to authenticated
  using (seller_id = (select auth.uid()))
  with check (seller_id = (select auth.uid()));
