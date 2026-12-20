-- Store Sync Security and Atomicity Fixes
--
-- 1. Lock down partner_catalog_links / partner_access_log INSERT policies: the
--    API writes both tables through the service role, so authenticated users
--    should not be able to forge links or poison another seller's access log.
-- 2. Make `ensure_tracked` atomic inside apply_store_stock() by accepting
--    p_ensure_tracked and enabling tracking + seeding a null quantity in the
--    same transaction as the guarded stock update.

-- ---------------------------------------------------------------------------
-- 1. Partner catalog table INSERT lockdown
-- ---------------------------------------------------------------------------

drop policy if exists partner_catalog_links_insert_partner on public.partner_catalog_links;
drop policy if exists partner_access_log_insert_partner on public.partner_access_log;

revoke insert on public.partner_catalog_links from authenticated;
revoke insert on public.partner_access_log from authenticated;

-- ---------------------------------------------------------------------------
-- 2. apply_store_stock(): optional atomic ensure_tracked
-- ---------------------------------------------------------------------------

drop function if exists public.apply_store_stock(
  uuid,
  uuid,
  integer,
  public.stock_movement_reason,
  text,
  uuid
);

create or replace function public.apply_store_stock(
  p_workspace_id uuid,
  p_variant_id uuid,
  p_target_quantity integer,
  p_reason public.stock_movement_reason,
  p_note text,
  p_performed_by uuid,
  p_ensure_tracked boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  variant record;
  new_movement_id uuid;
  before_qty integer;
  force_track boolean := false;
begin
  if p_target_quantity is null or p_target_quantity < 0 then
    raise exception 'stock_negative'
      using detail = 'Stock cannot be set below zero.';
  end if;

  if p_performed_by is null then
    raise exception 'performed_by_required';
  end if;

  select v.product_id, v.track_inventory, v.quantity_on_hand, v.reserved_quantity, p.seller_id
    into variant
  from public.product_variants v
  join public.products p on p.id = v.product_id
  where v.id = p_variant_id
    and v.workspace_id = p_workspace_id
  for update of v;

  if not found then
    raise exception 'variant_not_found'
      using errcode = 'no_data_found';
  end if;

  if coalesce(p_ensure_tracked, false)
     and (not variant.track_inventory or variant.quantity_on_hand is null) then
    force_track := true;
  end if;

  if not force_track
     and (not variant.track_inventory or variant.quantity_on_hand is null) then
    raise exception 'stock_not_tracked'
      using detail = 'This variant does not track inventory.';
  end if;

  before_qty := coalesce(variant.quantity_on_hand, 0);

  if p_target_quantity < variant.reserved_quantity then
    raise exception 'stock_below_reserved'
      using detail = variant.reserved_quantity::text;
  end if;

  if not force_track and p_target_quantity = before_qty then
    raise exception 'stock_unchanged'
      using detail = before_qty::text;
  end if;

  update public.product_variants
  set
    quantity_on_hand = p_target_quantity,
    track_inventory = case when force_track then true else track_inventory end
  where id = p_variant_id;

  insert into public.stock_movements (
    variant_id, product_id, workspace_id, seller_id, reason,
    quantity_delta, before_quantity_on_hand, after_quantity_on_hand,
    performed_by, note
  )
  values (
    p_variant_id,
    variant.product_id,
    p_workspace_id,
    variant.seller_id,
    p_reason,
    p_target_quantity - before_qty,
    before_qty,
    p_target_quantity,
    p_performed_by,
    nullif(btrim(p_note), '')
  )
  returning id into new_movement_id;

  return new_movement_id;
end;
$$;

comment on function public.apply_store_stock(uuid, uuid, integer, public.stock_movement_reason, text, uuid, boolean) is
  'Service-role sibling of adjust_stock(): locks the variant, enforces guards, optionally enables tracking atomically, and records the movement in one transaction.';

revoke all on function public.apply_store_stock(uuid, uuid, integer, public.stock_movement_reason, text, uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.apply_store_stock(uuid, uuid, integer, public.stock_movement_reason, text, uuid, boolean)
  to service_role;
