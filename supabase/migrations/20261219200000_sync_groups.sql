-- S08 Selective Multi-Store Inventory Sync (T-059..T-064)
-- Allows sellers to group selected SKUs/variants and push central stock changes
-- to selected connected stores (Shopify & WooCommerce) manually or on order confirm.

create table public.sync_groups (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  seller_id uuid not null,
  name text not null check (length(btrim(name)) between 1 and 120),
  is_active boolean not null default true,
  push_on_order_confirm boolean not null default true,
  last_synced_at timestamptz,
  last_sync_summary text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sync_groups_workspace_seller_fk
    foreign key (workspace_id, seller_id)
    references public.workspaces (id, seller_id)
    on delete cascade,
  constraint sync_groups_id_workspace_seller_uniq
    unique (id, workspace_id, seller_id)
);

create index sync_groups_workspace_idx on public.sync_groups (workspace_id);

create table public.sync_group_stores (
  sync_group_id uuid not null,
  store_id uuid not null,
  workspace_id uuid not null,
  seller_id uuid not null,
  primary key (sync_group_id, store_id),
  constraint sync_group_stores_group_fk
    foreign key (sync_group_id, workspace_id, seller_id)
    references public.sync_groups (id, workspace_id, seller_id)
    on delete cascade,
  constraint sync_group_stores_store_fk
    foreign key (store_id, workspace_id, seller_id)
    references public.connected_stores (id, workspace_id, seller_id)
    on delete cascade
);

create table public.sync_group_items (
  sync_group_id uuid not null,
  variant_id uuid not null references public.product_variants (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  workspace_id uuid not null,
  seller_id uuid not null,
  primary key (sync_group_id, variant_id),
  constraint sync_group_items_group_fk
    foreign key (sync_group_id, workspace_id, seller_id)
    references public.sync_groups (id, workspace_id, seller_id)
    on delete cascade
);

alter table public.sync_groups enable row level security;
alter table public.sync_group_stores enable row level security;
alter table public.sync_group_items enable row level security;

create policy sync_groups_select_own on public.sync_groups for select to authenticated using (seller_id = (select auth.uid()));
create policy sync_groups_insert_own on public.sync_groups for insert to authenticated with check (seller_id = (select auth.uid()));
create policy sync_groups_update_own on public.sync_groups for update to authenticated using (seller_id = (select auth.uid())) with check (seller_id = (select auth.uid()));
create policy sync_groups_delete_own on public.sync_groups for delete to authenticated using (seller_id = (select auth.uid()));

create policy sync_group_stores_select_own on public.sync_group_stores for select to authenticated using (seller_id = (select auth.uid()));
create policy sync_group_stores_insert_own on public.sync_group_stores for insert to authenticated with check (seller_id = (select auth.uid()));
create policy sync_group_stores_delete_own on public.sync_group_stores for delete to authenticated using (seller_id = (select auth.uid()));

create policy sync_group_items_select_own on public.sync_group_items for select to authenticated using (seller_id = (select auth.uid()));
create policy sync_group_items_insert_own on public.sync_group_items for insert to authenticated with check (seller_id = (select auth.uid()));
create policy sync_group_items_delete_own on public.sync_group_items for delete to authenticated using (seller_id = (select auth.uid()));

revoke all on public.sync_groups from anon;
revoke all on public.sync_group_stores from anon;
revoke all on public.sync_group_items from anon;
