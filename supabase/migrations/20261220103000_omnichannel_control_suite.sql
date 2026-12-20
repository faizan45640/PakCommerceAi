-- Multi-Store & Protection Suite:
-- 1. Per-product sync toggle + stock conflict tracking on product_external_links.
-- 2. Category-based sync rules (with per-product override via sync_enabled = false).
-- 3. Partner store catalog sharing grants (view_only / auto_sync, instant revoke).

alter table public.product_external_links
  add column sync_enabled boolean not null default true,
  add column conflict_external_qty integer,
  add column conflict_detected_at timestamptz;

create index product_external_links_conflicts_idx
  on public.product_external_links (workspace_id)
  where conflict_external_qty is not null;

create table public.category_sync_rules (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  seller_id uuid not null,
  category_id uuid not null references public.categories (id) on delete cascade,
  store_id uuid not null,
  auto_publish boolean not null default true,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint category_sync_rules_workspace_seller_fk
    foreign key (workspace_id, seller_id)
    references public.workspaces (id, seller_id)
    on delete cascade,
  constraint category_sync_rules_store_fk
    foreign key (store_id, workspace_id, seller_id)
    references public.connected_stores (id, workspace_id, seller_id)
    on delete cascade,
  constraint category_sync_rules_uniq
    unique (workspace_id, category_id, store_id)
);

create index category_sync_rules_workspace_idx
  on public.category_sync_rules (workspace_id);

create table public.partner_catalog_shares (
  id uuid primary key default gen_random_uuid(),
  owner_workspace_id uuid not null,
  owner_seller_id uuid not null,
  partner_email text not null check (length(btrim(partner_email)) between 3 and 255),
  permission text not null check (permission in ('view_only', 'auto_sync')) default 'view_only',
  category_id uuid references public.categories (id) on delete cascade,
  product_id uuid references public.products (id) on delete cascade,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint partner_catalog_shares_workspace_seller_fk
    foreign key (owner_workspace_id, owner_seller_id)
    references public.workspaces (id, seller_id)
    on delete cascade
);

create index partner_catalog_shares_owner_idx
  on public.partner_catalog_shares (owner_workspace_id)
  where revoked_at is null;

alter table public.category_sync_rules enable row level security;
alter table public.partner_catalog_shares enable row level security;

create policy category_sync_rules_select_own on public.category_sync_rules for select to authenticated using (seller_id = (select auth.uid()));
create policy category_sync_rules_insert_own on public.category_sync_rules for insert to authenticated with check (seller_id = (select auth.uid()));
create policy category_sync_rules_update_own on public.category_sync_rules for update to authenticated using (seller_id = (select auth.uid())) with check (seller_id = (select auth.uid()));
create policy category_sync_rules_delete_own on public.category_sync_rules for delete to authenticated using (seller_id = (select auth.uid()));

create policy partner_catalog_shares_select_own on public.partner_catalog_shares for select to authenticated using (owner_seller_id = (select auth.uid()));
create policy partner_catalog_shares_insert_own on public.partner_catalog_shares for insert to authenticated with check (owner_seller_id = (select auth.uid()));
create policy partner_catalog_shares_update_own on public.partner_catalog_shares for update to authenticated using (owner_seller_id = (select auth.uid())) with check (owner_seller_id = (select auth.uid()));
create policy partner_catalog_shares_delete_own on public.partner_catalog_shares for delete to authenticated using (owner_seller_id = (select auth.uid()));

revoke all on public.category_sync_rules from anon;
revoke all on public.partner_catalog_shares from anon;
