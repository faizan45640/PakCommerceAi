-- Enum types for orders.
--
-- Values mirror packages/shared/src/orders/index.ts exactly, in the same order.
-- A conformance test asserts they stay in step - if someone adds a Zod value
-- without adding it here, that test fails rather than an insert failing in
-- production.
--
-- Separate migration from the tables so that adding a value later (which needs
-- its own ALTER TYPE) has an obvious home.

-- Where an order is in its life. Which status may follow which is a separate
-- rule: see order_status_transition_allowed() in the next migration.
create type public.order_status as enum (
  'draft',      -- editable; does not reserve or deduct stock
  'confirmed',  -- accepted for fulfilment; the stock event
  'shipped',    -- handed to a courier
  'delivered',  -- fulfilled at the customer
  'cancelled',  -- terminal; abandoned before delivery
  'returned'    -- terminal; came back after shipping or delivery
);

-- Where the order came from.
create type public.order_channel as enum (
  'whatsapp',
  'shopify',
  'woocommerce',
  'instagram',
  'facebook',
  'manual'
);

create type public.order_payment_method as enum (
  'cod',      -- cash on delivery, the default in Pakistan
  'prepaid'
);
