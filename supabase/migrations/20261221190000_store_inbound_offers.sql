-- New products seen on a connected store wait here until the seller allows
-- them into PakCommerce (webhook detects; Store Sync shows Allow / Ignore).

create type public.store_inbound_offer_status as enum ('pending', 'accepted', 'dismissed');

create table public.store_inbound_offers (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  workspace_id uuid not null,
  seller_id uuid not null,
  provider public.store_provider not null,
  external_product_id text not null check (length(btrim(external_product_id)) between 1 and 120),
  title text not null check (length(btrim(title)) between 1 and 240),
  image_url text,
  -- NormalizedExternalProduct JSON used when the seller accepts.
  snapshot jsonb not null default '{}'::jsonb,
  status public.store_inbound_offer_status not null default 'pending',
  offered_at timestamptz not null default now(),
  decided_at timestamptz,
  constraint store_inbound_offers_store_tenant_fk
    foreign key (store_id, workspace_id, seller_id)
    references public.connected_stores (id, workspace_id, seller_id)
    on delete cascade,
  constraint store_inbound_offers_store_external_uniq
    unique (store_id, external_product_id)
);

create index store_inbound_offers_workspace_pending_idx
  on public.store_inbound_offers (workspace_id, offered_at desc)
  where status = 'pending';

alter table public.store_inbound_offers enable row level security;

create policy store_inbound_offers_select_own on public.store_inbound_offers
  for select to authenticated
  using (seller_id = (select auth.uid()));

create policy store_inbound_offers_update_own on public.store_inbound_offers
  for update to authenticated
  using (seller_id = (select auth.uid()))
  with check (seller_id = (select auth.uid()));

-- Inserts come from the service-role webhook path; sellers never insert directly.
revoke all on public.store_inbound_offers from anon;
revoke insert, delete on public.store_inbound_offers from authenticated;

comment on table public.store_inbound_offers is
  'Products created on Shopify/Woo that are not linked yet. Seller must Allow before import.';
