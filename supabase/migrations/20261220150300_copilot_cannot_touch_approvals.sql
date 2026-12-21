-- Stop the copilot's mutateDatabase tool from writing approval requests (T-092).
--
-- mutateDatabase runs the AI's SQL in the seller's own session, as the
-- `authenticated` role. The approval_requests update trigger treats that role
-- as the seller, so without this guard the AI could approve its own request:
--   update approval_requests set status = 'approved' where ...
-- That is exactly what the T-091 contract forbids (the AI is never an actor).
--
-- run_guarded_mutation sets pakcommerce.copilot_mutation = 'on' while it runs
-- (20261114170000), and seller SQL cannot reach set_config (20261114150000),
-- so the flag can be trusted. Any insert, update or delete on
-- approval_requests under that flag is refused. Requests are created and
-- decided only through the approval API (T-093) and the queue page (T-094).

create function public.refuse_copilot_approval_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('pakcommerce.copilot_mutation', true), '') = 'on' then
    raise exception
      'copilot_mutation_refused: approval requests cannot be changed through mutateDatabase'
      using errcode = 'insufficient_privilege',
            hint = 'Only the seller can approve or reject, from the approval queue.';
  end if;
  return null;
end;
$$;

comment on function public.refuse_copilot_approval_mutation() is
  'Trigger function. Refuses writes to approval_requests from the copilot mutateDatabase tool.';

revoke all on function public.refuse_copilot_approval_mutation() from public, anon, authenticated;

create trigger approval_requests_refuse_copilot_mutation
  before insert or update or delete on public.approval_requests
  for each statement execute function public.refuse_copilot_approval_mutation();
