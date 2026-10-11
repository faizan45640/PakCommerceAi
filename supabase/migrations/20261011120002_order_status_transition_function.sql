-- order_status_transition_allowed(): may an order move from one status to
-- another?
--
-- Mirrors ORDER_STATUS_TRANSITIONS in packages/shared/src/orders/index.ts:
--
--   draft      -> confirmed, cancelled
--   confirmed  -> shipped, cancelled
--   shipped    -> delivered, returned
--   delivered  -> returned
--   cancelled  -> (nothing; terminal)
--   returned   -> (nothing; terminal)
--
-- WHY IN THE DATABASE AS WELL. The contract's canTransition() guards the API,
-- but the API is not the only writer: the copilot can run SQL the model wrote,
-- and a sync job or a hand-written fix goes nowhere near Zod. A rule about what
-- an order is allowed to become is only a rule if it cannot be skipped.
--
-- One definition, used twice: by the trigger that validates a change of status
-- on orders, and by the check constraint on order_status_history. A conformance
-- test compares all 36 pairs against canTransition(), so the SQL and the
-- TypeScript cannot drift apart unnoticed.
--
-- IMMUTABLE, because the answer depends only on the arguments - which is also
-- what lets a check constraint call it. A status moving to itself is not a
-- transition and is not allowed, matching canTransition().

create function public.order_status_transition_allowed(
  p_from public.order_status,
  p_to public.order_status
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_from
    when 'draft' then p_to in ('confirmed', 'cancelled')
    when 'confirmed' then p_to in ('shipped', 'cancelled')
    when 'shipped' then p_to in ('delivered', 'returned')
    when 'delivered' then p_to in ('returned')
    else false
  end;
$$;

comment on function public.order_status_transition_allowed(public.order_status, public.order_status) is
  'Whether an order may move from one status to another. Mirrors ORDER_STATUS_TRANSITIONS in the shared contract.';

-- Functions are executable by PUBLIC by default and Supabase grants EXECUTE to
-- anon as well. It reveals nothing a logged-out visitor could not read in the
-- public source, but nothing logged-out has a reason to call it either.
revoke execute on function public.order_status_transition_allowed(public.order_status, public.order_status)
  from public, anon;
grant execute on function public.order_status_transition_allowed(public.order_status, public.order_status)
  to authenticated, service_role;
