-- Create public Supabase Storage buckets for permanent WhatsApp voice notes
-- and mirrored product images (so external Shopify/WooCommerce stores and the
-- HTTPS dashboard always have reliable, non-expiring HTTPS URLs).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  (
    'voice-notes',
    'voice-notes',
    true,
    16777216, -- 16 MB (WhatsApp inbound limit)
    array['audio/ogg', 'audio/opus', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/wav', 'audio/webm', 'audio/amr']
  ),
  (
    'product-images',
    'product-images',
    true,
    10485760, -- 10 MB
    array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']
  )
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Public read access so browser <audio>, <img>, Shopify, and WooCommerce can fetch assets directly.
-- Writes happen exclusively through the API's service_role client.
drop policy if exists "Public read voice-notes" on storage.objects;
create policy "Public read voice-notes"
  on storage.objects for select
  using (bucket_id = 'voice-notes');

drop policy if exists "Public read product-images" on storage.objects;
create policy "Public read product-images"
  on storage.objects for select
  using (bucket_id = 'product-images');
