-- Atomic full-customer reset RPC (service_role only) for clean end-to-end test wipes.
-- Allows cascade deletion of non-draft orders when the existing transaction-local
-- `pakcommerce.allow_order_lifecycle_change` flag is enabled inside this function.

create or replace function public.enforce_order_lifecycle_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' and not public.order_lifecycle_change_allowed() then
      raise exception
        'orders may only be inserted as draft; use transition_order_status for later statuses'
        using errcode = 'restrict_violation';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if (
      old.status is distinct from new.status
      or old.confirmed_at is distinct from new.confirmed_at
      or old.cancelled_at is distinct from new.cancelled_at
    ) and not public.order_lifecycle_change_allowed() then
      raise exception
        'order status changes must go through transition_order_status'
        using errcode = 'restrict_violation';
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.status <> 'draft' and not public.order_lifecycle_change_allowed() then
      raise exception
        'only draft orders can be deleted; cancel or transition instead'
        using errcode = 'restrict_violation';
    end if;
    return old;
  end if;

  return null;
end;
$$;

create or replace function public.enforce_order_item_mutable_only_on_draft()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  target_order_id uuid;
  order_status public.order_status;
begin
  if tg_op = 'DELETE' and public.order_lifecycle_change_allowed() then
    return old;
  end if;

  target_order_id := coalesce(new.order_id, old.order_id);

  select status into order_status
  from public.orders
  where id = target_order_id;

  -- Cascade delete of a draft order removes items while the parent still exists.
  if order_status is null then
    return coalesce(new, old);
  end if;

  if order_status <> 'draft' then
    raise exception
      'order line items are frozen after the order leaves draft'
      using errcode = 'restrict_violation';
  end if;

  return coalesce(new, old);
end;
$$;

create or replace function public.reset_customer_data(
  p_workspace_id uuid,
  p_customer_id uuid,
  p_conversation_ids uuid[] default '{}'::uuid[],
  p_order_ids uuid[] default '{}'::uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted_orders integer := 0;
  v_deleted_conversations integer := 0;
  v_deleted_customer boolean := false;
begin
  perform set_config('pakcommerce.allow_order_lifecycle_change', 'on', true);

  if coalesce(array_length(p_order_ids, 1), 0) > 0 then
    delete from public.orders
    where workspace_id = p_workspace_id
      and id = any(p_order_ids);
    get diagnostics v_deleted_orders = row_count;
  end if;

  if coalesce(array_length(p_conversation_ids, 1), 0) > 0 then
    delete from public.messages
    where workspace_id = p_workspace_id
      and conversation_id = any(p_conversation_ids);

    delete from public.conversations
    where workspace_id = p_workspace_id
      and id = any(p_conversation_ids);
    get diagnostics v_deleted_conversations = row_count;
  end if;

  if p_customer_id is not null then
    delete from public.customer_notes
    where workspace_id = p_workspace_id
      and customer_id = p_customer_id;

    delete from public.customers
    where workspace_id = p_workspace_id
      and id = p_customer_id;
    v_deleted_customer := found;
  end if;

  return jsonb_build_object(
    'deletedOrders', v_deleted_orders,
    'deletedConversations', v_deleted_conversations,
    'customerDeleted', v_deleted_customer
  );
end;
$$;

revoke all on function public.reset_customer_data(uuid, uuid, uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.reset_customer_data(uuid, uuid, uuid[], uuid[]) to service_role;
