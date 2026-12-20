-- Store Sync Integrity Fixes (OBJ-01 / SCP-02 / FR-01 / FR-02 / FR-14 / NFR-02)
--
-- 1. `last_synced_qty` on product_external_links gives conflict detection a real
--    baseline (UC-05 / Figure B.1) instead of comparing against central stock.
-- 2. `apply_store_stock()` is the service-role entry point that shares every
--    guard and the row lock of `adjust_stock()` (DD-08). Webhooks, imports and
--    conflict resolution run with the service role, which has no auth.uid(),
--    so they cannot call `adjust_stock()` directly.
-- 3. `transition_order_status()` now completes the order lifecycle: cancelling a
--    confirmed order or returning a shipped/delivered order restores central
--    stock in the same transaction as the status change.
-- 4. `created_via` accepts `store_webhook` for orders imported from connected
--    Shopify/WooCommerce stores.
-- 5. Partner catalog sharing gets cross-tenant RLS (partners can read shared
--    products through the database) plus link and access-log tables used for
--    propagation and the partner view.

-- ---------------------------------------------------------------------------
-- 1. Conflict baseline + imported-order source
-- ---------------------------------------------------------------------------

alter table public.product_external_links
  add column if not exists last_synced_qty integer;

comment on column public.product_external_links.last_synced_qty is
  'Stock quantity last confirmed on the external store. Used to tell a legitimate store-side change from a two-sided conflict (UC-05).';

alter table public.orders
  drop constraint if exists orders_created_via_valid;

alter table public.orders
  add constraint orders_created_via_valid
  check (created_via in ('manual', 'copilot', 'whatsapp_ai', 'store_webhook'));

-- ---------------------------------------------------------------------------
-- 2. apply_store_stock(): service-role stock write sharing adjust_stock rules
-- ---------------------------------------------------------------------------

create or replace function public.apply_store_stock(
  p_workspace_id uuid,
  p_variant_id uuid,
  p_target_quantity integer,
  p_reason public.stock_movement_reason,
  p_note text,
  p_performed_by uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  variant record;
  new_movement_id uuid;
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

  if not variant.track_inventory or variant.quantity_on_hand is null then
    raise exception 'stock_not_tracked'
      using detail = 'This variant does not track inventory.';
  end if;

  if p_target_quantity < variant.reserved_quantity then
    raise exception 'stock_below_reserved'
      using detail = variant.reserved_quantity::text;
  end if;

  if p_target_quantity = variant.quantity_on_hand then
    raise exception 'stock_unchanged'
      using detail = variant.quantity_on_hand::text;
  end if;

  update public.product_variants
  set quantity_on_hand = p_target_quantity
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
    p_target_quantity - variant.quantity_on_hand,
    variant.quantity_on_hand,
    p_target_quantity,
    p_performed_by,
    nullif(btrim(p_note), '')
  )
  returning id into new_movement_id;

  return new_movement_id;
end;
$$;

comment on function public.apply_store_stock(uuid, uuid, integer, public.stock_movement_reason, text, uuid) is
  'Service-role sibling of adjust_stock(): locks the variant, enforces guards, and records the movement atomically.';

revoke all on function public.apply_store_stock(uuid, uuid, integer, public.stock_movement_reason, text, uuid)
  from public, anon, authenticated;
grant execute on function public.apply_store_stock(uuid, uuid, integer, public.stock_movement_reason, text, uuid)
  to service_role;

-- ---------------------------------------------------------------------------
-- 3. Complete order lifecycle with stock restoration
-- ---------------------------------------------------------------------------

create or replace function public.transition_order_status(
  p_order_id uuid,
  p_workspace_id uuid,
  p_to_status public.order_status,
  p_note text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_status public.order_status;
  v_seller_id uuid;
  v_address text;
  history_id uuid;
  line record;
  variant record;
  available integer;
  new_on_hand integer;
begin
  select status, seller_id, customer_address_line
  into current_status, v_seller_id, v_address
  from public.orders
  where id = p_order_id
    and workspace_id = p_workspace_id
  for update;

  if not found then
    raise exception 'order not found' using errcode = 'no_data_found';
  end if;

  if not public.is_allowed_order_status_transition(current_status, p_to_status) then
    raise exception
      'illegal order status transition: % → %', current_status, p_to_status
      using errcode = 'check_violation';
  end if;

  if p_note is not null and char_length(p_note) > 500 then
    raise exception 'note must be at most 500 characters'
      using errcode = 'check_violation';
  end if;

  if p_to_status = 'confirmed' then
    if v_address is null or btrim(v_address) = '' then
      raise exception 'address_required'
        using detail = 'A delivery address is required to confirm an order.';
    end if;

    for line in
      select oi.variant_id, sum(oi.quantity)::integer as quantity
      from public.order_items oi
      where oi.order_id = p_order_id
      group by oi.variant_id
    loop
      select v.id, v.product_id, v.track_inventory, v.quantity_on_hand, v.reserved_quantity
      into variant
      from public.product_variants v
      where v.id = line.variant_id
        and v.workspace_id = p_workspace_id
      for update of v;

      if not found then
        raise exception 'variant_not_found'
          using errcode = 'no_data_found',
                detail = line.variant_id::text;
      end if;

      if not variant.track_inventory or variant.quantity_on_hand is null then
        continue;
      end if;

      available := variant.quantity_on_hand - variant.reserved_quantity;
      if available < line.quantity then
        raise exception 'insufficient_stock'
          using detail = format(
            '%s:%s:%s',
            line.variant_id::text,
            available::text,
            line.quantity::text
          );
      end if;

      new_on_hand := variant.quantity_on_hand - line.quantity;
      if new_on_hand < 0 then
        raise exception 'stock_negative'
          using detail = 'Stock cannot go below zero.';
      end if;
      if new_on_hand < variant.reserved_quantity then
        raise exception 'stock_below_reserved'
          using detail = variant.reserved_quantity::text;
      end if;

      update public.product_variants
      set quantity_on_hand = new_on_hand
      where id = line.variant_id;

      insert into public.stock_movements (
        variant_id, product_id, workspace_id, seller_id, reason,
        quantity_delta, before_quantity_on_hand, after_quantity_on_hand,
        performed_by, note
      )
      values (
        line.variant_id,
        variant.product_id,
        p_workspace_id,
        v_seller_id,
        'sale'::public.stock_movement_reason,
        -line.quantity,
        variant.quantity_on_hand,
        new_on_hand,
        (select auth.uid()),
        format('Order %s confirmed', p_order_id::text)
      );
    end loop;
  elsif p_to_status = 'returned'
     or (current_status = 'confirmed' and p_to_status = 'cancelled') then
    -- Restock: a confirmed order cancelled before shipment, or a shipped /
    -- delivered parcel returned (RTO). Runs in the same transaction as the
    -- status change so central stock can never drift from the lifecycle.
    for line in
      select oi.variant_id, sum(oi.quantity)::integer as quantity
      from public.order_items oi
      where oi.order_id = p_order_id
      group by oi.variant_id
    loop
      select v.id, v.product_id, v.track_inventory, v.quantity_on_hand
      into variant
      from public.product_variants v
      where v.id = line.variant_id
        and v.workspace_id = p_workspace_id
      for update of v;

      if not found then
        continue;
      end if;

      if not variant.track_inventory or variant.quantity_on_hand is null then
        continue;
      end if;

      new_on_hand := variant.quantity_on_hand + line.quantity;

      update public.product_variants
      set quantity_on_hand = new_on_hand
      where id = line.variant_id;

      insert into public.stock_movements (
        variant_id, product_id, workspace_id, seller_id, reason,
        quantity_delta, before_quantity_on_hand, after_quantity_on_hand,
        performed_by, note
      )
      values (
        line.variant_id,
        variant.product_id,
        p_workspace_id,
        v_seller_id,
        'return'::public.stock_movement_reason,
        line.quantity,
        variant.quantity_on_hand,
        new_on_hand,
        (select auth.uid()),
        case
          when p_to_status = 'returned'
            then format('Order %s returned; stock restored', p_order_id::text)
          else format('Order %s cancelled after confirmation; stock restored', p_order_id::text)
        end
      );
    end loop;
  end if;

  perform set_config('pakcommerce.allow_order_lifecycle_change', 'on', true);

  update public.orders
  set
    status = p_to_status,
    confirmed_at = case
      when p_to_status = 'confirmed' then clock_timestamp()
      else confirmed_at
    end,
    cancelled_at = case
      when p_to_status = 'cancelled' then clock_timestamp()
      else null
    end
  where id = p_order_id;

  insert into public.order_status_history (
    order_id, workspace_id, seller_id, from_status, to_status, performed_by, note
  )
  values (
    p_order_id,
    p_workspace_id,
    v_seller_id,
    current_status,
    p_to_status,
    auth.uid(),
    p_note
  )
  returning id into history_id;

  return history_id;
end;
$$;

comment on function public.transition_order_status(uuid, uuid, public.order_status, text) is
  'Atomic status change + history. Confirmation deducts stock; cancel-after-confirm and returns restore it.';

grant execute on function public.transition_order_status(uuid, uuid, public.order_status, text)
  to authenticated, service_role;
revoke execute on function public.transition_order_status(uuid, uuid, public.order_status, text)
  from anon;

-- ---------------------------------------------------------------------------
-- 4. Partner catalog sharing: cross-tenant RLS + links + access log
-- ---------------------------------------------------------------------------

create or replace function public.partner_can_view_product(p_product_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.partner_catalog_shares s
    join public.products p on p.id = p_product_id
    where s.revoked_at is null
      and s.owner_workspace_id = p.workspace_id
      and lower(s.partner_email) = lower(coalesce((select auth.jwt() ->> 'email'), ''))
      and (s.product_id is null or s.product_id = p.id)
      and (s.category_id is null or s.category_id = any(p.category_ids))
  );
$$;

comment on function public.partner_can_view_product(uuid) is
  'True when an active partner catalog share grants the current user read access to the product.';

revoke all on function public.partner_can_view_product(uuid) from public, anon;
grant execute on function public.partner_can_view_product(uuid) to authenticated, service_role;

create policy partner_catalog_shares_select_partner
  on public.partner_catalog_shares for select to authenticated
  using (
    revoked_at is null
    and lower(partner_email) = lower(coalesce((select auth.jwt() ->> 'email'), ''))
  );

create policy products_select_partner_shared
  on public.products for select to authenticated
  using (public.partner_can_view_product(id));

create policy product_variants_select_partner_shared
  on public.product_variants for select to authenticated
  using (public.partner_can_view_product(product_id));

create policy product_images_select_partner_shared
  on public.product_images for select to authenticated
  using (public.partner_can_view_product(product_id));

create table public.partner_catalog_links (
  id uuid primary key default gen_random_uuid(),
  share_id uuid not null references public.partner_catalog_shares (id) on delete cascade,
  owner_workspace_id uuid not null,
  owner_seller_id uuid not null,
  owner_product_id uuid not null references public.products (id) on delete cascade,
  owner_variant_id uuid not null references public.product_variants (id) on delete cascade,
  partner_workspace_id uuid not null,
  partner_seller_id uuid not null,
  partner_product_id uuid not null references public.products (id) on delete cascade,
  partner_variant_id uuid not null references public.product_variants (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint partner_catalog_links_owner_fk
    foreign key (owner_workspace_id, owner_seller_id)
    references public.workspaces (id, seller_id)
    on delete cascade,
  constraint partner_catalog_links_partner_fk
    foreign key (partner_workspace_id, partner_seller_id)
    references public.workspaces (id, seller_id)
    on delete cascade,
  constraint partner_catalog_links_uniq
    unique (share_id, owner_variant_id, partner_workspace_id)
);

create index partner_catalog_links_owner_variant_idx
  on public.partner_catalog_links (owner_workspace_id, owner_variant_id);
create index partner_catalog_links_partner_idx
  on public.partner_catalog_links (partner_workspace_id, partner_seller_id);

create table public.partner_access_log (
  id uuid primary key default gen_random_uuid(),
  share_id uuid not null references public.partner_catalog_shares (id) on delete cascade,
  owner_workspace_id uuid not null,
  owner_seller_id uuid not null,
  partner_workspace_id uuid not null,
  partner_seller_id uuid not null,
  partner_email text not null,
  action text not null check (action in ('view_catalog', 'import_product', 'publish_product')),
  product_id uuid references public.products (id) on delete set null,
  created_at timestamptz not null default now()
);

create index partner_access_log_owner_idx
  on public.partner_access_log (owner_workspace_id, created_at desc);

alter table public.partner_catalog_links enable row level security;
alter table public.partner_access_log enable row level security;

create policy partner_catalog_links_select_own
  on public.partner_catalog_links for select to authenticated
  using (
    partner_seller_id = (select auth.uid())
    or owner_seller_id = (select auth.uid())
  );

create policy partner_catalog_links_insert_partner
  on public.partner_catalog_links for insert to authenticated
  with check (partner_seller_id = (select auth.uid()));

create policy partner_catalog_links_delete_own
  on public.partner_catalog_links for delete to authenticated
  using (
    partner_seller_id = (select auth.uid())
    or owner_seller_id = (select auth.uid())
  );

create policy partner_access_log_select_own
  on public.partner_access_log for select to authenticated
  using (
    owner_seller_id = (select auth.uid())
    or partner_seller_id = (select auth.uid())
  );

create policy partner_access_log_insert_partner
  on public.partner_access_log for insert to authenticated
  with check (partner_seller_id = (select auth.uid()));

grant select, insert, delete on public.partner_catalog_links to authenticated, service_role;
grant select, insert on public.partner_access_log to authenticated, service_role;
revoke all on public.partner_catalog_links from anon;
revoke all on public.partner_access_log from anon;
