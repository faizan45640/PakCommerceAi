-- S07 Store Import Connection MVP (T-053, T-056, T-057)
-- Connected Shopify / WooCommerce / Mock stores, encrypted credential storage,
-- idempotent external product links, and append-only sync run logs.

create type public.store_provider as enum ('shopify', 'woocommerce', 'mock');
create type public.store_status as enum ('connected', 'error', 'disconnected');
create type public.sync_run_status as enum ('running', 'succeeded', 'partial', 'failed');

create table public.connected_stores (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  seller_id uuid not null,
  provider public.store_provider not null,
  name text not null check (length(btrim(name)) between 1 and 120),
  store_url text not null check (store_url ~* '^https://'),
  status public.store_status not null default 'connected',
  -- AES-256-GCM ciphertext produced server-side via STORE_CREDENTIALS_KEY.
  -- Never returned by REST APIs; only credential_hint is exposed to clients.
  credentials_enc text not null,
  credential_hint text,
  product_count integer not null default 0 check (product_count >= 0),
  order_count integer not null default 0 check (order_count >= 0),
  last_synced_at timestamptz,
  last_sync_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint connected_stores_workspace_seller_fk
    foreign key (workspace_id, seller_id)
    references public.workspaces (id, seller_id)
    on delete cascade,
  constraint connected_stores_workspace_provider_url_uniq
    unique (workspace_id, provider, store_url),
  constraint connected_stores_id_workspace_seller_uniq
    unique (id, workspace_id, seller_id)
);

create index connected_stores_workspace_seller_idx
  on public.connected_stores (workspace_id, seller_id);

create table public.store_sync_logs (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  workspace_id uuid not null,
  seller_id uuid not null,
  provider public.store_provider not null,
  status public.sync_run_status not null default 'running',
  fetched_count integer not null default 0 check (fetched_count >= 0),
  created_count integer not null default 0 check (created_count >= 0),
  updated_count integer not null default 0 check (updated_count >= 0),
  skipped_count integer not null default 0 check (skipped_count >= 0),
  error_summary text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint store_sync_logs_store_tenant_fk
    foreign key (store_id, workspace_id, seller_id)
    references public.connected_stores (id, workspace_id, seller_id)
    on delete cascade
);

create index store_sync_logs_store_started_idx
  on public.store_sync_logs (store_id, started_at desc);

create index store_sync_logs_workspace_started_idx
  on public.store_sync_logs (workspace_id, started_at desc);

create table public.product_external_links (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  workspace_id uuid not null,
  seller_id uuid not null,
  external_product_id text not null,
  external_variant_id text not null,
  product_id uuid not null references public.products (id) on delete cascade,
  variant_id uuid not null references public.product_variants (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint product_external_links_store_tenant_fk
    foreign key (store_id, workspace_id, seller_id)
    references public.connected_stores (id, workspace_id, seller_id)
    on delete cascade,
  constraint product_external_links_store_ext_uniq
    unique (store_id, external_product_id, external_variant_id)
);

create index product_external_links_product_idx
  on public.product_external_links (product_id);

-- RLS: tenant isolation enforced inside Postgres on every table.
alter table public.connected_stores enable row level security;
alter table public.store_sync_logs enable row level security;
alter table public.product_external_links enable row level security;

create policy connected_stores_select_own on public.connected_stores
  for select to authenticated
  using (seller_id = (select auth.uid()));

create policy connected_stores_insert_own on public.connected_stores
  for insert to authenticated
  with check (seller_id = (select auth.uid()));

create policy connected_stores_update_own on public.connected_stores
  for update to authenticated
  using (seller_id = (select auth.uid()))
  with check (seller_id = (select auth.uid()));

create policy connected_stores_delete_own on public.connected_stores
  for delete to authenticated
  using (seller_id = (select auth.uid()));

create policy store_sync_logs_select_own on public.store_sync_logs
  for select to authenticated
  using (seller_id = (select auth.uid()));

create policy store_sync_logs_insert_own on public.store_sync_logs
  for insert to authenticated
  with check (seller_id = (select auth.uid()));

create policy store_sync_logs_update_own on public.store_sync_logs
  for update to authenticated
  using (seller_id = (select auth.uid()))
  with check (seller_id = (select auth.uid()));

create policy product_external_links_select_own on public.product_external_links
  for select to authenticated
  using (seller_id = (select auth.uid()));

create policy product_external_links_insert_own on public.product_external_links
  for insert to authenticated
  with check (seller_id = (select auth.uid()));

create policy product_external_links_update_own on public.product_external_links
  for update to authenticated
  using (seller_id = (select auth.uid()))
  with check (seller_id = (select auth.uid()));

create policy product_external_links_delete_own on public.product_external_links
  for delete to authenticated
  using (seller_id = (select auth.uid()));

-- Revoke anon privileges explicitly.
revoke all on public.connected_stores from anon;
revoke all on public.store_sync_logs from anon;
revoke all on public.product_external_links from anon;

-- Column-level posture: authenticated clients cannot read credentials_enc directly.
revoke select (credentials_enc) on public.connected_stores from authenticated;
