import { parsePriceToMinor } from "@pakcommerce/integrations/stores";

import { createApiSupabaseAdminClient } from "../lib/supabase.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function untyped(client: unknown): any {
  return client;
}

export interface ExternalOrderLineItem {
  externalVariantId: string | null;
  externalProductId: string | null;
  title: string;
  variantTitle: string | null;
  sku: string | null;
  quantity: number;
  unitPriceMinor: number;
}

export interface ExternalOrderInput {
  store: {
    id: string;
    workspace_id: string;
    seller_id: string;
    order_count: number;
  };
  channel: "shopify" | "woocommerce";
  externalOrderId: string;
  externalOrderNumber: string | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  customerCity: string;
  customerAddressLine: string | null;
  shippingFeeMinor: number;
  paymentMethod: "cod" | "prepaid";
  note: string | null;
  items: ExternalOrderLineItem[];
}

function cleanPhone(raw: string | null | undefined): string | null {
  const digits = (raw ?? "").replace(/[^\d+]/g, "");
  if (digits.length >= 5 && digits.length <= 32) return digits;
  return null;
}

/**
 * Resolves a unique phone key for an external order:
 * 1. If the order carries a valid phone number, use it.
 * 2. Else if it has an email matching an existing customer in this workspace, reuse that customer's phone.
 * 3. Else use a unique per-order digit fallback (never a shared placeholder like +923000000000)
 *    so unrelated phone-less buyers never merge into one Customer 360 profile.
 */
async function resolveCustomerPhone(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  input: ExternalOrderInput,
): Promise<string> {
  const direct = cleanPhone(input.customerPhone);
  if (direct) return direct;

  const email = input.customerEmail?.trim().toLowerCase() || null;
  if (email) {
    const { data: matched } = await admin
      .from("customers")
      .select("phone")
      .eq("workspace_id", input.store.workspace_id)
      .ilike("email", email)
      .limit(1)
      .maybeSingle();
    if (matched?.phone && typeof matched.phone === "string") {
      return matched.phone;
    }
  }

  const orderDigits = input.externalOrderId.replace(/\D/g, "");
  const suffix = orderDigits.length >= 5 ? orderDigits.slice(-15) : String(Date.now());
  return `999${suffix}`.slice(0, 32);
}

function cleanCity(raw: string | null | undefined): string {
  const city = (raw ?? "").trim().slice(0, 80);
  return city || "Unknown";
}

function cleanName(raw: string | null | undefined): string {
  const name = (raw ?? "").trim().slice(0, 160);
  return name || "Store Buyer";
}

/**
 * Imports a Shopify or WooCommerce order into `public.orders` (as `draft` for seller review)
 * along with linked `order_items` and `order_external_links` for idempotency.
 *
 * Customer 360 (`customers` + `customer_summary`) is refreshed automatically by Postgres triggers.
 */
export async function importExternalOrder(
  input: ExternalOrderInput,
): Promise<{ imported: boolean; orderId: string | null }> {
  const admin = createApiSupabaseAdminClient();

  const { data: existing } = await untyped(admin)
    .from("order_external_links")
    .select("order_id")
    .eq("store_id", input.store.id)
    .eq("external_order_id", input.externalOrderId)
    .maybeSingle();

  if (existing?.order_id) {
    return { imported: false, orderId: existing.order_id as string };
  }

  // Match external line items to local product_variants via product_external_links.
  const extVariantIds = input.items
    .map((item) => item.externalVariantId)
    .filter((id): id is string => Boolean(id));

  const linkByExtVariant = new Map<string, { product_id: string; variant_id: string }>();
  if (extVariantIds.length > 0) {
    const { data: links } = await untyped(admin)
      .from("product_external_links")
      .select("external_variant_id, product_id, variant_id")
      .eq("store_id", input.store.id)
      .in("external_variant_id", extVariantIds);
    for (const row of (links ?? []) as Array<{
      external_variant_id: string;
      product_id: string;
      variant_id: string;
    }>) {
      linkByExtVariant.set(row.external_variant_id, {
        product_id: row.product_id,
        variant_id: row.variant_id,
      });
    }
  }

  const matchedItems = input.items
    .map((item) => {
      const match = item.externalVariantId ? linkByExtVariant.get(item.externalVariantId) : undefined;
      if (!match) return null;
      const qty = Math.max(1, Math.round(item.quantity));
      const unitPrice = Math.max(0, Math.round(item.unitPriceMinor));
      return {
        product_id: match.product_id,
        variant_id: match.variant_id,
        title: item.title.slice(0, 180) || "Item",
        variant_title: (item.variantTitle?.trim() || "Default").slice(0, 160),
        sku: item.sku?.trim() || null,
        quantity: qty,
        unit_price_amount_minor: unitPrice,
        line_total_amount_minor: qty * unitPrice,
        currency: "PKR",
      };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null);

  if (matchedItems.length === 0) {
    return { imported: false, orderId: null };
  }

  const subtotalMinor = matchedItems.reduce((sum, item) => sum + item.line_total_amount_minor, 0);
  const shippingMinor = Math.max(0, Math.round(input.shippingFeeMinor));
  const totalMinor = subtotalMinor + shippingMinor;

  const refLabel = input.externalOrderNumber ? `#${input.externalOrderNumber}` : input.externalOrderId;
  const noteText = [
    `Imported from ${input.channel === "shopify" ? "Shopify" : "WooCommerce"} (${refLabel})`,
    input.note?.trim() || "",
  ]
    .filter(Boolean)
    .join(" — ")
    .slice(0, 1000);

  const resolvedPhone = await resolveCustomerPhone(untyped(admin), input);

  const { data: orderRow, error: orderErr } = await untyped(admin)
    .from("orders")
    .insert({
      workspace_id: input.store.workspace_id,
      seller_id: input.store.seller_id,
      status: "draft",
      channel: input.channel,
      created_via: "store_webhook",
      payment_method: input.paymentMethod,
      customer_name: cleanName(input.customerName),
      customer_phone: resolvedPhone,
      customer_email: input.customerEmail?.trim() || null,
      customer_city: cleanCity(input.customerCity),
      customer_address_line: input.customerAddressLine?.trim().slice(0, 300) || null,
      subtotal_amount_minor: subtotalMinor,
      shipping_fee_amount_minor: shippingMinor,
      total_amount_minor: totalMinor,
      currency: "PKR",
      note: noteText,
    })
    .select("id")
    .single();

  if (orderErr || !orderRow?.id) {
    console.error("[external-order-import] Failed to create order:", orderErr);
    return { imported: false, orderId: null };
  }

  const orderId = orderRow.id as string;

  await untyped(admin).from("order_items").insert(
    matchedItems.map((item) => ({
      ...item,
      order_id: orderId,
      workspace_id: input.store.workspace_id,
      seller_id: input.store.seller_id,
    })),
  );

  await untyped(admin).from("order_external_links").insert({
    store_id: input.store.id,
    workspace_id: input.store.workspace_id,
    seller_id: input.store.seller_id,
    external_order_id: input.externalOrderId,
    external_order_number: input.externalOrderNumber,
    order_id: orderId,
  });

  await untyped(admin).from("order_status_history").insert({
    order_id: orderId,
    workspace_id: input.store.workspace_id,
    seller_id: input.store.seller_id,
    from_status: null,
    to_status: "draft",
    note: `Imported from ${input.channel === "shopify" ? "Shopify" : "WooCommerce"} (${refLabel})`,
  });

  // Only count orders that were actually imported (matched at least one linked line item).
  await untyped(admin)
    .from("connected_stores")
    .update({ order_count: (input.store.order_count ?? 0) + 1, updated_at: new Date().toISOString() })
    .eq("id", input.store.id);

  return { imported: true, orderId };
}

/** Parses a Shopify `orders/create` webhook payload into `ExternalOrderInput`. */
export function mapShopifyOrderPayload(
  store: ExternalOrderInput["store"],
  payload: Record<string, unknown>,
): ExternalOrderInput {
  const shipping = (payload.shipping_address ?? payload.billing_address ?? {}) as Record<
    string,
    unknown
  >;
  const customer = (payload.customer ?? {}) as Record<string, unknown>;
  const rawName =
    (typeof shipping.name === "string" && shipping.name.trim()) ||
    [customer.first_name, customer.last_name].filter((p) => typeof p === "string").join(" ").trim() ||
    "Shopify Buyer";
  const rawPhone =
    (typeof shipping.phone === "string" && shipping.phone) ||
    (typeof payload.phone === "string" && payload.phone) ||
    (typeof customer.phone === "string" && customer.phone) ||
    "";
  const addressLine = [shipping.address1, shipping.address2]
    .filter((p): p is string => typeof p === "string" && Boolean(p.trim()))
    .join(", ");

  const financialStatus = String(payload.financial_status ?? "").toLowerCase();
  const paymentMethod: "cod" | "prepaid" = financialStatus === "paid" ? "prepaid" : "cod";

  const shippingLines = Array.isArray(payload.shipping_lines)
    ? (payload.shipping_lines as Array<Record<string, unknown>>)
    : [];
  const shippingMinor = shippingLines.reduce(
    (sum, line) => sum + parsePriceToMinor(String(line.price ?? "0")),
    0,
  );

  const lineItems = Array.isArray(payload.line_items)
    ? (payload.line_items as Array<Record<string, unknown>>)
    : [];

  return {
    store,
    channel: "shopify",
    externalOrderId: String(payload.id ?? ""),
    externalOrderNumber:
      payload.order_number !== undefined ? String(payload.order_number) : null,
    customerName: rawName,
    customerPhone: rawPhone,
    customerEmail: typeof payload.email === "string" ? payload.email : null,
    customerCity: typeof shipping.city === "string" ? shipping.city : "",
    customerAddressLine: addressLine || null,
    shippingFeeMinor: shippingMinor,
    paymentMethod,
    note: typeof payload.note === "string" ? payload.note : null,
    items: lineItems.map((item) => ({
      externalVariantId: item.variant_id != null ? String(item.variant_id) : null,
      externalProductId: item.product_id != null ? String(item.product_id) : null,
      title: typeof item.title === "string" ? item.title : "Item",
      variantTitle: typeof item.variant_title === "string" ? item.variant_title : null,
      sku: typeof item.sku === "string" ? item.sku : null,
      quantity: Number(item.quantity ?? 1),
      unitPriceMinor: parsePriceToMinor(String(item.price ?? "0")),
    })),
  };
}

/** Parses a WooCommerce `order.created` webhook payload into `ExternalOrderInput`. */
export function mapWooCommerceOrderPayload(
  store: ExternalOrderInput["store"],
  payload: Record<string, unknown>,
): ExternalOrderInput {
  const billing = (payload.billing ?? {}) as Record<string, unknown>;
  const shipping = (payload.shipping ?? {}) as Record<string, unknown>;
  const rawName =
    [shipping.first_name, shipping.last_name]
      .filter((p): p is string => typeof p === "string" && Boolean(p.trim()))
      .join(" ") ||
    [billing.first_name, billing.last_name]
      .filter((p): p is string => typeof p === "string" && Boolean(p.trim()))
      .join(" ") ||
    "WooCommerce Buyer";
  const addressLine = [shipping.address_1 || billing.address_1, shipping.address_2 || billing.address_2]
    .filter((p): p is string => typeof p === "string" && Boolean(p.trim()))
    .join(", ");

  const payMethodRaw = String(payload.payment_method ?? "").toLowerCase();
  const paymentMethod: "cod" | "prepaid" =
    payMethodRaw === "cod" || payMethodRaw === "" ? "cod" : "prepaid";

  const lineItems = Array.isArray(payload.line_items)
    ? (payload.line_items as Array<Record<string, unknown>>)
    : [];

  return {
    store,
    channel: "woocommerce",
    externalOrderId: String(payload.id ?? ""),
    externalOrderNumber:
      typeof payload.number === "string" && payload.number ? payload.number : null,
    customerName: rawName,
    customerPhone: typeof billing.phone === "string" ? billing.phone : "",
    customerEmail: typeof billing.email === "string" ? billing.email : null,
    customerCity:
      (typeof shipping.city === "string" && shipping.city) ||
      (typeof billing.city === "string" && billing.city) ||
      "",
    customerAddressLine: addressLine || null,
    shippingFeeMinor: parsePriceToMinor(String(payload.shipping_total ?? "0")),
    paymentMethod,
    note: typeof payload.customer_note === "string" ? payload.customer_note : null,
    items: lineItems.map((item) => {
      const extVar =
        item.variation_id && Number(item.variation_id) > 0
          ? String(item.variation_id)
          : item.product_id != null
            ? String(item.product_id)
            : null;
      return {
        externalVariantId: extVar,
        externalProductId: item.product_id != null ? String(item.product_id) : null,
        title: typeof item.name === "string" ? item.name : "Item",
        variantTitle: null,
        sku: typeof item.sku === "string" ? item.sku : null,
        quantity: Number(item.quantity ?? 1),
        unitPriceMinor: parsePriceToMinor(String(item.price ?? "0")),
      };
    }),
  };
}
