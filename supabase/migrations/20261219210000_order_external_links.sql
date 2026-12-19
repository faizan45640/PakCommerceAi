-- S08 External Order Import (Shopify & WooCommerce -> PakCommerce Orders + Customer 360)
-- Ensures retried webhooks never duplicate orders and links each external order to public.orders.

create table public.order_external_links (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  workspace_id uuid not null,
  seller_id uuid not null,
  external_order_id text not null,
  external_order_number text,
  order_id uuid not null references public.orders (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint order_external_links_store_tenant_fk
    foreign key (store_id, workspace_id, seller_id)
    references public.connected_stores (id, workspace_id, seller_id)
    on delete cascade,
  constraint order_external_links_store_ext_uniq
    unique (store_id, external_order_id)
);

create index order_external_links_order_idx
  on public.order_external_links (order_id);

alter table public.order_external_links enable row level security;

create policy order_external_links_select_own on public.order_external_links
  for select to authenticated
  using (seller_id = (select auth.uid()));

revoke all on public.order_external_links from anon;
