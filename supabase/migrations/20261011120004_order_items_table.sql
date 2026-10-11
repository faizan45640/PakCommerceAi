-- The order_items table: the lines of an order.
--
-- Mirrors orderItemSchema in packages/shared/src/orders/index.ts.
--
-- A line references a VARIANT, not a product - the variant is the thing a
-- customer actually buys ("Lawn Kurta, Medium"), and it is where price and
-- stock live.
--
-- title, variant_title, sku and unit price are SNAPSHOTS taken when the line is
-- added. A product renamed or repriced next month must not rewrite what a
-- customer was sold last month.
--
-- No currency column: an order has exactly one currency, on orders. A second
-- copy per line could only ever agree with it or be wrong.

create table public.order_items (
  id uuid primary key default gen_random_uuid(),

  order_id uuid not null,
  -- Carried so RLS and tenant filters need no join. The composite key below
  -- guarantees both match the order's.
  workspace_id uuid not null,
  seller_id uuid not null,

  product_id uuid not null,
  variant_id uuid not null,

  title text not null,
  variant_title text,
  sku text,

  quantity integer not null,
  unit_price_amount_minor integer not null,
  -- Derived, not stored by the application. A writable line total would be a
  -- second answer to "what does this line cost" and would eventually disagree
  -- with quantity times price.
  line_total_amount_minor bigint
    generated always as (quantity::bigint * unit_price_amount_minor) stored,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- A line cannot drift into a different workspace or seller from its order.
  constraint order_items_order_fkey
    foreign key (order_id, workspace_id, seller_id)
    references public.orders (id, workspace_id, seller_id)
    on delete cascade,

  -- The variant must be a real variant of that product, in this workspace.
  --
  -- NO ACTION and DEFERRED, deliberately. Not CASCADE: deleting a variant on
  -- its own must not erase the record that it was sold, so that is refused.
  -- Deferred to commit, so that removing a whole workspace still works - by
  -- then the workspace cascade has removed the orders and their lines too. A
  -- non-deferred check fires inside the cascade and blocks it; that mistake
  -- was made once already, on stock_movements.
  constraint order_items_variant_fkey
    foreign key (variant_id, product_id, workspace_id)
    references public.product_variants (id, product_id, workspace_id)
    deferrable initially deferred,

  constraint order_items_title_not_blank check (btrim(title) <> ''),
  constraint order_items_title_max_length check (char_length(title) <= 180),
  constraint order_items_variant_title_length
    check (variant_title is null or char_length(variant_title) between 1 and 160),
  constraint order_items_quantity_positive check (quantity > 0),
  -- Zero is allowed (a free gift line); negative is not.
  constraint order_items_unit_price_non_negative check (unit_price_amount_minor >= 0)
);

create index order_items_order_id_idx on public.order_items (order_id);
create index order_items_workspace_id_idx on public.order_items (workspace_id);
create index order_items_seller_id_idx on public.order_items (seller_id);
-- "Which orders contain this variant?" - best sellers, and the stock event.
create index order_items_variant_id_idx on public.order_items (variant_id);

create trigger order_items_set_updated_at
  before update on public.order_items
  for each row
  execute function public.set_updated_at();

comment on table public.order_items is
  'A line of an order. References a variant; title, sku and unit price are snapshots.';
comment on column public.order_items.unit_price_amount_minor is
  'Price per unit when the line was added, in minor units. A snapshot, not a live price.';
comment on column public.order_items.line_total_amount_minor is
  'Generated: quantity * unit_price_amount_minor. Not writable.';
