-- S08 Store Sync Integrity (real-time webhooks + variant/price/stock/photo re-sync)
-- 1. Map Shopify inventory_item_id + location_id on product_external_links for O(1) webhook updates.
-- 2. Store per-store encrypted WooCommerce webhook secret (never exposed to clients, SEC-03).
-- 3. Track variant_count separately from product_count so seller UI shows honest counts.

alter table public.product_external_links
  add column external_inventory_item_id text,
  add column external_location_id text,
  add column last_synced_at timestamptz;

create index product_external_links_store_inv_item_idx
  on public.product_external_links (store_id, external_inventory_item_id)
  where external_inventory_item_id is not null;

alter table public.connected_stores
  add column webhook_secret_enc text,
  add column variant_count integer not null default 0 check (variant_count >= 0);

-- Keep encrypted webhook secret strictly server-only, matching credentials_enc.
revoke select (webhook_secret_enc) on public.connected_stores from authenticated;
