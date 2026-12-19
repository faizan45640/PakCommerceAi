-- S07 Shopify 1-click OAuth (UC-01, FR-12, DD-14, SEC-03)
-- Single-use OAuth state nonces and idempotent webhook event deduplication.

create table public.shopify_oauth_states (
  nonce text primary key check (length(nonce) between 32 and 128),
  workspace_id uuid not null,
  seller_id uuid not null,
  shop text not null check (shop ~ '^[a-z0-9][a-z0-9-]*\.myshopify\.com$'),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  constraint shopify_oauth_states_workspace_seller_fk
    foreign key (workspace_id, seller_id)
    references public.workspaces (id, seller_id)
    on delete cascade
);

create index shopify_oauth_states_expires_idx
  on public.shopify_oauth_states (expires_at);

create table public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (length(btrim(provider)) between 1 and 40),
  event_id text not null check (length(btrim(event_id)) between 1 and 200),
  topic text not null check (length(btrim(topic)) between 1 and 120),
  shop_domain text,
  payload jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now(),
  constraint webhook_events_provider_event_uniq
    unique (provider, event_id)
);

create index webhook_events_shop_received_idx
  on public.webhook_events (provider, shop_domain, received_at desc);

-- Server-only tables: RLS enabled with no anon/authenticated policies.
alter table public.shopify_oauth_states enable row level security;
alter table public.webhook_events enable row level security;

revoke all on public.shopify_oauth_states from anon, authenticated;
revoke all on public.webhook_events from anon, authenticated;
