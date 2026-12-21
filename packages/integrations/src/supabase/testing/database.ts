/**
 * Connection and fixture helpers for tier-2 (integration) database tests.
 *
 * These talk to a real Postgres — the local Supabase stack started by
 * `npx supabase start`. Nothing here is used by production code; it exists so
 * schema and RLS tests can be written without repeating setup in every file.
 *
 * Isolation strategy: every test runs inside a transaction that is always rolled
 * back. Tests therefore never see each other's rows and never need cleanup, and
 * the database is in the same state after the suite as before it.
 */

import { Client } from "pg";

/** Local Supabase Postgres. Never a deployed database. */
export const LOCAL_DATABASE_URL =
  process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

export interface Seller {
  userId: string;
  sellerId: string;
  workspaceId: string;
}

export async function connect(): Promise<Client> {
  const client = new Client({ connectionString: LOCAL_DATABASE_URL });
  await client.connect();
  return client;
}

/**
 * Runs `body` inside a transaction and always rolls it back.
 *
 * Returns whatever `body` returns so a test can assert on it after the rollback.
 */
export async function withRollback<T>(
  client: Client,
  body: (client: Client) => Promise<T>,
): Promise<T> {
  await client.query("begin");
  try {
    return await body(client);
  } finally {
    await client.query("rollback");
  }
}

/**
 * Creates a full seller chain: auth user -> profile -> seller profile -> workspace.
 *
 * `seller_profiles.id` is `profiles.id` is `auth.users.id`, so the returned
 * `sellerId` and `userId` are the same value. Both are returned because the
 * tests read better when the intent is explicit.
 */
export async function createSeller(client: Client, label: string): Promise<Seller> {
  const {
    rows: [user],
  } = await client.query<{ id: string }>(
    // Only columns present in every gotrue schema version. Later versions add
    // email_confirmed_at and others; naming them would tie this suite to one CLI
    // version, and the four of us do not all upgrade on the same day. Nothing
    // here signs in - RLS tests set the JWT claim directly - so a minimal row is
    // enough.
    `insert into auth.users (id, aud, role, email, encrypted_password,
                             created_at, updated_at)
     values (gen_random_uuid(), 'authenticated', 'authenticated', $1, '',
             now(), now())
     returning id`,
    [`${label}@pakcommerce.test`],
  );

  // handle_new_user() fires on this insert and creates profiles,
  // seller_profiles, and the default workspace from signup-derived values.
  // Align them with the deterministic fixture names below instead of
  // inserting second rows (that would violate the primary keys).
  await client.query(`update public.profiles set full_name = $2 where id = $1`, [
    user.id,
    label,
  ]);

  await client.query(
    `update public.seller_profiles set business_name = $2, slug = $3 where id = $1`,
    [user.id, `${label} Traders`, `${label}-traders`],
  );

  // Do NOT insert a workspace here. Inserting the seller profile fires
  // seller_profiles_create_default_workspace, which creates one automatically -
  // that is production behaviour, and creating a second would make every
  // "reads only their own workspaces" assertion count two rows.
  const {
    rows: [workspace],
  } = await client.query<{ id: string }>(
    `select id from public.workspaces where seller_id = $1 and is_default`,
    [user.id],
  );

  return { userId: user.id, sellerId: user.id, workspaceId: workspace.id };
}

/** Inserts a product as the table owner, bypassing RLS. For arranging fixtures. */
export async function insertProduct(
  client: Client,
  seller: Seller,
  slug: string,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const {
    rows: [product],
  } = await client.query<{ id: string }>(
    `insert into public.products (workspace_id, seller_id, title, slug, status)
     values ($1, $2, $3, $4, coalesce($5, 'draft')::public.product_status)
     returning id`,
    [
      overrides.workspaceId ?? seller.workspaceId,
      overrides.sellerId ?? seller.sellerId,
      overrides.title ?? `Product ${slug}`,
      slug,
      overrides.status ?? null,
    ],
  );

  return product.id;
}

/** Inserts a variant as the table owner, bypassing RLS. For arranging fixtures. */
export async function insertVariant(
  client: Client,
  seller: Seller,
  productId: string,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const {
    rows: [variant],
  } = await client.query<{ id: string }>(
    `insert into public.product_variants
       (product_id, workspace_id, title, sku, price_amount_minor,
        track_inventory, quantity_on_hand, low_stock_threshold)
     values ($1, $2, 'Default', $3, 250000, $4, $5, $6)
     returning id`,
    [
      productId,
      seller.workspaceId,
      overrides.sku ?? null,
      overrides.trackInventory ?? true,
      overrides.quantity === undefined ? 10 : overrides.quantity,
      overrides.threshold ?? null,
    ],
  );

  return variant.id;
}

/**
 * Inserts a stock movement as whoever the connection currently is - the table
 * owner by default, or a seller when called inside `asUser`.
 *
 * Defaults describe a valid "received 5" movement, so a test overrides only the
 * one field it is about.
 */
export async function insertStockMovement(
  client: Client,
  seller: Seller,
  productId: string,
  variantId: string,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const {
    rows: [movement],
  } = await client.query<{ id: string }>(
    `insert into public.stock_movements
       (variant_id, product_id, workspace_id, seller_id, reason,
        quantity_delta, before_quantity_on_hand, after_quantity_on_hand,
        performed_by, note)
     values ($1, $2, $3, $4, $5::public.stock_movement_reason, $6, $7, $8, $9, $10)
     returning id`,
    [
      variantId,
      overrides.productId ?? productId,
      overrides.workspaceId ?? seller.workspaceId,
      overrides.sellerId ?? seller.sellerId,
      overrides.reason ?? "purchase",
      overrides.delta ?? 5,
      overrides.before ?? 10,
      overrides.after ?? 15,
      overrides.performedBy ?? seller.userId,
      overrides.note ?? null,
    ],
  );

  return movement.id;
}

/**
 * Inserts a draft order as whoever the connection currently is.
 *
 * Defaults: one-item money shape (subtotal 250000, shipping 0, total 250000),
 * channel manual, payment COD, customer snapshot filled.
 */
export async function insertOrder(
  client: Client,
  seller: Seller,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const status = (overrides.status as string | null | undefined) ?? null;
  // Non-draft inserts need the lifecycle gate (production path is draft-only).
  if (status && status !== "draft") {
    await client.query(
      `select set_config('pakcommerce.allow_order_lifecycle_change', 'on', true)`,
    );
  }

  const {
    rows: [order],
  } = await client.query<{ id: string }>(
    `insert into public.orders
       (workspace_id, seller_id, status, channel, payment_method,
        customer_name, customer_phone, customer_city, customer_email,
        customer_address_line,
        subtotal_amount_minor, shipping_fee_amount_minor, total_amount_minor,
        currency, note, confirmed_at, cancelled_at)
     values ($1, $2, coalesce($3, 'draft')::public.order_status,
             coalesce($4, 'manual')::public.order_channel,
             coalesce($5, 'cod')::public.order_payment_method,
             $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
     returning id`,
    [
      overrides.workspaceId ?? seller.workspaceId,
      overrides.sellerId ?? seller.sellerId,
      status,
      overrides.channel ?? null,
      overrides.paymentMethod ?? null,
      overrides.customerName ?? "Test Customer",
      overrides.customerPhone ?? "+923001234567",
      overrides.customerCity ?? "Lahore",
      overrides.customerEmail ?? null,
      overrides.customerAddressLine ?? null,
      overrides.subtotal ?? 250000,
      overrides.shippingFee ?? 0,
      overrides.total ?? 250000,
      overrides.currency ?? "PKR",
      overrides.note ?? null,
      overrides.confirmedAt ?? null,
      overrides.cancelledAt ?? null,
    ],
  );

  return order.id;
}

/** Inserts an order line item. Defaults match a single 250000 PKR unit. */
export async function insertOrderItem(
  client: Client,
  seller: Seller,
  orderId: string,
  productId: string,
  variantId: string,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const quantity = (overrides.quantity as number | undefined) ?? 1;
  const unitPrice = (overrides.unitPrice as number | undefined) ?? 250000;
  const lineTotal =
    (overrides.lineTotal as number | undefined) ?? quantity * unitPrice;

  const {
    rows: [item],
  } = await client.query<{ id: string }>(
    `insert into public.order_items
       (order_id, product_id, variant_id, workspace_id, seller_id,
        title, variant_title, sku, quantity,
        unit_price_amount_minor, line_total_amount_minor, currency)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     returning id`,
    [
      orderId,
      productId,
      variantId,
      overrides.workspaceId ?? seller.workspaceId,
      overrides.sellerId ?? seller.sellerId,
      overrides.title ?? "Product",
      overrides.variantTitle ?? "Default",
      overrides.sku ?? null,
      quantity,
      unitPrice,
      lineTotal,
      overrides.currency ?? "PKR",
    ],
  );

  return item.id;
}

/**
 * Inserts a status-history row. Defaults to the initial draft-creation entry
 * (`from_status` null → `to_status` draft).
 */
export async function insertOrderStatusHistory(
  client: Client,
  seller: Seller,
  orderId: string,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const fromStatus =
    overrides.fromStatus === undefined ? null : overrides.fromStatus;
  // Transition rows (from_status set) require the lifecycle gate.
  if (fromStatus !== null && fromStatus !== undefined) {
    await client.query(
      `select set_config('pakcommerce.allow_order_lifecycle_change', 'on', true)`,
    );
  }

  const {
    rows: [history],
  } = await client.query<{ id: string }>(
    `insert into public.order_status_history
       (order_id, workspace_id, seller_id, from_status, to_status,
        performed_by, note)
     values ($1, $2, $3,
             $4::public.order_status,
             coalesce($5, 'draft')::public.order_status,
             $6, $7)
     returning id`,
    [
      orderId,
      overrides.workspaceId ?? seller.workspaceId,
      overrides.sellerId ?? seller.sellerId,
      fromStatus,
      overrides.toStatus ?? null,
      overrides.performedBy ?? seller.userId,
      overrides.note ?? null,
    ],
  );

  return history.id;
}

/**
 * Inserts an approval request as whoever the connection currently is: the
 * table owner (the system) by default, or a seller when called inside
 * `asUser`. The entity is derived from the action, as approvalEntityOf does.
 *
 * `overrides.createdAt` / `expiresAt` let a test arrange an already-expired
 * request; a seller session ignores them (the insert trigger sets both).
 */
export async function insertApprovalRequest(
  client: Client,
  seller: Seller,
  action: { kind: string } & Record<string, unknown>,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const entityType =
    action.kind === "stock.update" || action.kind === "product.update_price"
      ? "product_variant"
      : action.kind === "product.update_product"
        ? "product"
        : "order";
  const entityId =
    entityType === "product_variant"
      ? action.variantId
      : entityType === "product"
        ? action.productId
        : action.orderId;

  const {
    rows: [request],
  } = await client.query<{ id: string }>(
    `insert into public.approval_requests
       (workspace_id, seller_id, requested_by, action_kind, action,
        entity_type, entity_id, reasons, status, created_at, expires_at)
     values ($1, $2, $3::public.approval_requester, $4::public.approval_action_kind, $5::jsonb,
             $6::public.approval_entity_type, $7, $8::public.approval_reason[],
             coalesce($9, 'pending')::public.approval_status,
             coalesce($10::timestamptz, now()),
             coalesce($11::timestamptz, now() + interval '24 hours'))
     returning id`,
    [
      overrides.workspaceId ?? seller.workspaceId,
      overrides.sellerId ?? seller.sellerId,
      overrides.requestedBy ?? "ai_copilot",
      overrides.actionKind ?? action.kind,
      JSON.stringify(action),
      overrides.entityType ?? entityType,
      overrides.entityId ?? entityId,
      overrides.reasons ?? ["ai_changes_stock"],
      overrides.status ?? null,
      overrides.createdAt ?? null,
      overrides.expiresAt ?? null,
    ],
  );

  return request.id;
}

/**
 * Runs `body` as an authenticated Supabase user, so RLS policies apply and
 * `auth.uid()` returns `userId`.
 *
 * `set local` scopes both settings to the surrounding transaction, so the
 * connection is back to its normal role as soon as withRollback finishes.
 */
export async function asUser<T>(
  client: Client,
  userId: string,
  body: () => Promise<T>,
): Promise<T> {
  await client.query(`set local role authenticated`);
  await client.query(`select set_config('request.jwt.claims', $1, true)`, [
    JSON.stringify({ sub: userId, role: "authenticated" }),
  ]);

  try {
    return await body();
  } finally {
    await restoreRole(client);
  }
}

/** Runs `body` as the anonymous (logged-out) Supabase role. */
export async function asAnon<T>(client: Client, body: () => Promise<T>): Promise<T> {
  await client.query(`set local role anon`);

  try {
    return await body();
  } finally {
    await restoreRole(client);
  }
}

/**
 * Restores the owning role, tolerating an aborted transaction.
 *
 * When the body failed - which is exactly what an RLS denial test expects - the
 * transaction is aborted and every further command errors with "current
 * transaction is aborted". Letting that escape would replace the RLS error the
 * test is asserting on with a meaningless one.
 */
async function restoreRole(client: Client): Promise<void> {
  try {
    await client.query(`set local role postgres`);
  } catch {
    // Transaction already aborted; withRollback will clean it up.
  }
}
