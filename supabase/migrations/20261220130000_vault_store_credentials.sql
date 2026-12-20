-- NFR-04 / DD-13 / SEC-02: provider credentials live in Supabase Vault.
-- `connected_stores` holds only references (vault secret ids), never ciphertext.

create extension if not exists supabase_vault with schema vault;

alter table public.connected_stores
  add column credentials_secret_id uuid,
  add column webhook_secret_id uuid;

-- Existing AES ciphertext columns cannot be decrypted inside SQL. Drop them so
-- no secret material remains in application tables; affected stores must reconnect.
alter table public.connected_stores
  drop column credentials_enc,
  drop column webhook_secret_enc;

update public.connected_stores
set status = 'error',
    last_sync_error = 'Store credentials must be reconnected after the Vault migration.',
    updated_at = now()
where credentials_secret_id is null;

-- Keep secret references server-only like the previous ciphertext columns.
revoke select (credentials_secret_id, webhook_secret_id) on public.connected_stores from authenticated;

-- Server-only Vault wrappers. Only service_role may execute these functions.
create or replace function public.store_credential_secret_create(
  p_secret text,
  p_name text
)
returns uuid
language sql
security definer
set search_path = public, vault, pg_temp
as $$
  select vault.create_secret(
    p_secret,
    p_name,
    'PakCommerce connected store credential'
  );
$$;

create or replace function public.store_credential_secret_read(p_id uuid)
returns text
language sql
stable
security definer
set search_path = public, vault, pg_temp
as $$
  select decrypted_secret
  from vault.decrypted_secrets
  where id = p_id;
$$;

create or replace function public.store_credential_secret_update(
  p_id uuid,
  p_secret text,
  p_name text
)
returns void
language plpgsql
security definer
set search_path = public, vault, pg_temp
as $$
begin
  perform vault.update_secret(
    p_id,
    p_secret,
    p_name,
    'PakCommerce connected store credential'
  );
end;
$$;

create or replace function public.store_credential_secret_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, vault, pg_temp
as $$
begin
  if p_id is not null then
    delete from vault.secrets where id = p_id;
  end if;
end;
$$;

revoke all on function public.store_credential_secret_create(text, text) from public, anon, authenticated;
revoke all on function public.store_credential_secret_read(uuid) from public, anon, authenticated;
revoke all on function public.store_credential_secret_update(uuid, text, text) from public, anon, authenticated;
revoke all on function public.store_credential_secret_delete(uuid) from public, anon, authenticated;

grant execute on function public.store_credential_secret_create(text, text) to service_role;
grant execute on function public.store_credential_secret_read(uuid) to service_role;
grant execute on function public.store_credential_secret_update(uuid, text, text) to service_role;
grant execute on function public.store_credential_secret_delete(uuid) to service_role;

-- Keep Vault secrets in sync with store rows: remove old secrets when references
-- change and remove both secrets when a store is disconnected.
create or replace function public.connected_stores_cleanup_vault_secrets()
returns trigger
language plpgsql
security definer
set search_path = public, vault, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if old.credentials_secret_id is not null then
      delete from vault.secrets where id = old.credentials_secret_id;
    end if;
    if old.webhook_secret_id is not null then
      delete from vault.secrets where id = old.webhook_secret_id;
    end if;
    return old;
  end if;

  if old.credentials_secret_id is distinct from new.credentials_secret_id
     and old.credentials_secret_id is not null then
    delete from vault.secrets where id = old.credentials_secret_id;
  end if;
  if old.webhook_secret_id is distinct from new.webhook_secret_id
     and old.webhook_secret_id is not null then
    delete from vault.secrets where id = old.webhook_secret_id;
  end if;
  return new;
end;
$$;

revoke all on function public.connected_stores_cleanup_vault_secrets() from public, anon, authenticated;

create trigger connected_stores_cleanup_vault_secrets_delete
after delete on public.connected_stores
for each row execute function public.connected_stores_cleanup_vault_secrets();

create trigger connected_stores_cleanup_vault_secrets_update
after update of credentials_secret_id, webhook_secret_id on public.connected_stores
for each row execute function public.connected_stores_cleanup_vault_secrets();
