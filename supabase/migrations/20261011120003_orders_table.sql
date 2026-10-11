-- The orders table.
--
-- Mirrors orderSchema in packages/shared/src/orders/index.ts. That contract is
-- the source of truth for shape; this file is the source of truth for storage.
--
-- Deliberately NOT here:
--   items        - their own table, next migration
--   customer_id  - the customer on an order is a SNAPSHOT (name, phone, city,
--                  address as they were when the order was placed). A link to a
--                  customer record belongs to the Customer 360 contract.
--   courier, COD risk, payments - later slices
--
-- The lifecycle rules (which status may follow which, stamping confirmed_at,
-- writing status history) are triggers in a later migration, once all three
-- tables exist.

create table public.orders (
  id uuid primary key default gen_random_uuid(),

  -- Tenancy. Same pattern as products: both ids, and a composite key that makes
  -- it impossible for them to disagree with the workspace's real owner.
  workspace_id uuid not null,
  seller_id uuid not null,

  status public.order_status not null default 'draft',
  channel public.order_channel not null default 'manual',
  payment_method public.order_payment_method not null default 'cod',

  -- Customer snapshot. Flat columns rather than jsonb so the order list can
  -- search and sort on name, phone and city, and so each has its own constraint.
  customer_name text not null,
  customer_phone text not null,
  customer_city text not null,
  customer_email text,
  -- Optional on a draft, required once confirmed (see the check below).
  customer_address_line text,

  -- Money is integer MINOR units (paisa), never a float. bigint for the sums:
  -- a 200-line order can exceed what a 32-bit integer holds.
  --
  -- subtotal is DERIVED from the order's items and kept in step by a trigger;
  -- total is derived from subtotal and shipping by the database itself. Neither
  -- is something a caller gets to decide, so neither can be wrong.
  subtotal_amount_minor bigint not null default 0,
  shipping_fee_amount_minor integer not null default 0,
  total_amount_minor bigint
    generated always as (subtotal_amount_minor + shipping_fee_amount_minor) stored,
  -- One currency for the whole order; the contract requires subtotal, shipping
  -- and total to agree, and one column cannot disagree with itself.
  currency text not null default 'PKR',

  note text,

  -- Set by the lifecycle trigger when the status changes, not by callers.
  confirmed_at timestamptz,
  cancelled_at timestamptz,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint orders_workspace_seller_fkey
    foreign key (workspace_id, seller_id)
    references public.workspaces (id, seller_id)
    on delete cascade,

  -- Lets order_items and order_status_history declare one composite key on
  -- (order, workspace, seller), so a line or a history entry cannot name an
  -- order together with a workspace or seller it does not belong to.
  constraint orders_id_workspace_seller_key unique (id, workspace_id, seller_id),

  -- Limits below mirror the Zod contract. Enforcing them here too means a sync
  -- job, an admin client or hand-written SQL cannot store an order the
  -- application would consider invalid.
  constraint orders_customer_name_not_blank check (btrim(customer_name) <> ''),
  constraint orders_customer_name_max_length check (char_length(customer_name) <= 160),
  constraint orders_customer_phone_length
    check (char_length(btrim(customer_phone)) between 5 and 32),
  constraint orders_customer_city_not_blank check (btrim(customer_city) <> ''),
  constraint orders_customer_city_max_length check (char_length(customer_city) <= 80),
  -- Shape check only: something on each side of an @. Real validation is the
  -- contract's job; this stops nonsense reaching storage.
  constraint orders_customer_email_shape
    check (customer_email is null or customer_email ~ '^[^@\s]+@[^@\s]+$'),
  constraint orders_customer_address_max_length
    check (customer_address_line is null or char_length(customer_address_line) <= 300),
  constraint orders_note_max_length check (note is null or char_length(note) <= 1000),

  constraint orders_subtotal_non_negative check (subtotal_amount_minor >= 0),
  constraint orders_shipping_fee_non_negative check (shipping_fee_amount_minor >= 0),
  constraint orders_currency_iso check (currency ~ '^[A-Z]{3}$'),

  -- A draft has not been confirmed, so it cannot say when it was.
  constraint orders_draft_not_confirmed
    check (status <> 'draft' or confirmed_at is null),
  -- Everything past confirmation was confirmed at some moment, and is going to
  -- a courier, so it needs an address to go to. A cancelled order is exempt: a
  -- draft can be cancelled without ever having had either.
  constraint orders_confirmed_path_complete
    check (
      status in ('draft', 'cancelled')
      or (
        confirmed_at is not null
        and customer_address_line is not null
        and btrim(customer_address_line) <> ''
      )
    ),
  constraint orders_cancelled_at_matches_status
    check ((status = 'cancelled') = (cancelled_at is not null))
);

-- Every tenant-scoped read filters on workspace_id first. These three are the
-- order list: by status, and the two default sorts.
create index orders_workspace_status_idx on public.orders (workspace_id, status);
create index orders_workspace_updated_idx on public.orders (workspace_id, updated_at desc);
create index orders_workspace_created_idx on public.orders (workspace_id, created_at desc);
create index orders_seller_id_idx on public.orders (seller_id);
-- "Has this number ordered before?" - the question a seller asks first.
create index orders_workspace_customer_phone_idx
  on public.orders (workspace_id, customer_phone);

create trigger orders_set_updated_at
  before update on public.orders
  for each row
  execute function public.set_updated_at();

comment on table public.orders is
  'A customer order. Lines live on order_items; every change of status is recorded in order_status_history.';
comment on column public.orders.subtotal_amount_minor is
  'Sum of the order''s line totals, in minor units. Maintained by trigger; a written value is replaced.';
comment on column public.orders.total_amount_minor is
  'Generated: subtotal_amount_minor + shipping_fee_amount_minor. Not writable.';
comment on column public.orders.customer_address_line is
  'Optional on a draft. Required once the order is confirmed, because a courier needs it.';
comment on column public.orders.confirmed_at is
  'When the order was confirmed. Set by the lifecycle trigger.';
