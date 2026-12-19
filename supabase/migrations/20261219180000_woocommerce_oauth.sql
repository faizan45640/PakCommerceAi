-- S07 WooCommerce 1-click Application Authentication (UC-01, FR-12, DD-14, SEC-03)
-- Single-use state nonces passed as `user_id` to `/wc-auth/v1/authorize`.

create table public.woocommerce_oauth_states (
  nonce text primary key check (length(nonce) between 32 and 128),
  workspace_id uuid not null,
  seller_id uuid not null,
  store_url text not null check (store_url ~* '^https://'),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  constraint woocommerce_oauth_states_workspace_seller_fk
    foreign key (workspace_id, seller_id)
    references public.workspaces (id, seller_id)
    on delete cascade
);

create index woocommerce_oauth_states_expires_idx
  on public.woocommerce_oauth_states (expires_at);

-- Server-only table: RLS enabled with no anon/authenticated policies.
alter table public.woocommerce_oauth_states enable row level security;

revoke all on public.woocommerce_oauth_states from anon, authenticated;
