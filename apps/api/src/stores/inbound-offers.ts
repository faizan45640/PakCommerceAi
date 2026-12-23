import type { StoreInboundOffer, StoreProvider } from "@pakcommerce/shared";
import {
  createStoreConnector,
  parsePriceToMinor,
  type NormalizedExternalProduct,
  type NormalizedExternalVariant,
} from "@pakcommerce/integrations/stores";

import { ConflictError, NotFoundError, ValidationError } from "../lib/http-errors.js";
import { createApiSupabaseAdminClient } from "../lib/supabase.js";
import type { SellerContext } from "../middleware/seller-context.js";
import { readStoreCredentialsSecret } from "./credential-vault.js";
import { buildShopifyConnectorOptions } from "./connector-options.js";
import { importNormalizedExternalProduct } from "./store-service.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function untyped(client: unknown): any {
  return client;
}

const OFFER_COLUMNS =
  "id, store_id, workspace_id, seller_id, provider, external_product_id, title, image_url, snapshot, status, offered_at, decided_at";

interface OfferRow {
  id: string;
  store_id: string;
  workspace_id: string;
  seller_id: string;
  provider: StoreProvider;
  external_product_id: string;
  title: string;
  image_url: string | null;
  snapshot: NormalizedExternalProduct | Record<string, unknown>;
  status: "pending" | "accepted" | "dismissed";
  offered_at: string;
  decided_at: string | null;
}

function mapOffer(row: OfferRow, storeName: string): StoreInboundOffer {
  return {
    id: row.id,
    storeId: row.store_id,
    storeName,
    workspaceId: row.workspace_id,
    provider: row.provider,
    externalProductId: row.external_product_id,
    title: row.title,
    imageUrl: row.image_url,
    status: row.status,
    offeredAt: row.offered_at,
    decidedAt: row.decided_at,
  };
}

function stripHtml(html: string | null | undefined): string | null {
  if (!html) return null;
  const text = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return text || null;
}

/** Build a NormalizedExternalProduct from a Shopify products/* webhook payload. */
export function normalizeShopifyProductPayload(
  payload: Record<string, unknown>,
): NormalizedExternalProduct | null {
  if (payload.id === undefined) return null;
  const variantsRaw = Array.isArray(payload.variants)
    ? (payload.variants as Array<Record<string, unknown>>)
    : [];
  const variants: NormalizedExternalVariant[] = variantsRaw
    .filter((v) => v.id !== undefined)
    .map((v) => {
      const trackInventory = v.inventory_management === "shopify";
      return {
        externalId: String(v.id),
        inventoryItemId: v.inventory_item_id != null ? String(v.inventory_item_id) : null,
        title: typeof v.title === "string" && v.title.trim() ? v.title.trim() : "Default",
        sku: typeof v.sku === "string" ? v.sku.trim() || null : null,
        priceAmountMinor: parsePriceToMinor(String(v.price ?? "0")),
        compareAtAmountMinor:
          v.compare_at_price != null && String(v.compare_at_price).trim()
            ? parsePriceToMinor(String(v.compare_at_price))
            : null,
        currency: "PKR",
        quantityOnHand: trackInventory
          ? Math.max(0, Number(v.inventory_quantity ?? 0))
          : null,
        trackInventory,
      };
    });

  if (variants.length === 0) return null;

  const rawStatus = String(payload.status ?? "").toLowerCase();
  const status =
    rawStatus === "active" ? "active" : rawStatus === "archived" ? "archived" : "draft";
  const tags =
    typeof payload.tags === "string"
      ? payload.tags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
      : [];
  const images = Array.isArray(payload.images)
    ? (payload.images as Array<Record<string, unknown>>)
    : [];
  const imageUrl =
    typeof images[0]?.src === "string"
      ? images[0].src
      : typeof (payload.image as { src?: string } | undefined)?.src === "string"
        ? (payload.image as { src: string }).src
        : null;

  const categories =
    typeof payload.product_type === "string" && payload.product_type.trim()
      ? [payload.product_type.trim()]
      : [];

  return {
    externalId: String(payload.id),
    title:
      typeof payload.title === "string" && payload.title.trim()
        ? payload.title.trim()
        : `Product ${payload.id}`,
    description: stripHtml(
      typeof payload.body_html === "string" ? payload.body_html : null,
    ),
    vendor: typeof payload.vendor === "string" ? payload.vendor.trim() || null : null,
    status,
    tags,
    categories,
    imageUrl,
    variants,
  };
}

/** Build a NormalizedExternalProduct from a Woo product.* webhook payload (simple products). */
export function normalizeWooCommerceProductPayload(
  payload: Record<string, unknown>,
): NormalizedExternalProduct | null {
  if (payload.id === undefined) return null;
  const type = String(payload.type ?? "simple").toLowerCase();
  // Variable products need variation fetches at accept-time; still queue a stub.
  const trackInventory = Boolean(payload.manage_stock);
  const variants: NormalizedExternalVariant[] =
    type === "variable"
      ? []
      : [
          {
            externalId: String(payload.id),
            title: "Default",
            sku: typeof payload.sku === "string" ? payload.sku.trim() || null : null,
            priceAmountMinor: parsePriceToMinor(String(payload.price ?? payload.regular_price ?? "0")),
            compareAtAmountMinor: null,
            currency: "PKR",
            quantityOnHand: trackInventory
              ? Math.max(0, Number(payload.stock_quantity ?? 0))
              : null,
            trackInventory,
          },
        ];

  const rawStatus = String(payload.status ?? "").toLowerCase();
  const status =
    rawStatus === "publish" ? "active" : rawStatus === "trash" ? "archived" : "draft";
  const tags = Array.isArray(payload.tags)
    ? (payload.tags as Array<{ name?: string }>)
        .map((t) => t.name?.trim() ?? "")
        .filter(Boolean)
    : [];
  const images = Array.isArray(payload.images)
    ? (payload.images as Array<{ src?: string }>)
    : [];

  const categories = Array.isArray(payload.categories)
    ? (payload.categories as Array<{ name?: string }>)
        .map((c) => c.name?.trim() ?? "")
        .filter(Boolean)
    : [];

  return {
    externalId: String(payload.id),
    title:
      typeof payload.name === "string" && payload.name.trim()
        ? payload.name.trim()
        : `Product ${payload.id}`,
    description: stripHtml(
      typeof payload.short_description === "string"
        ? payload.short_description
        : typeof payload.description === "string"
          ? payload.description
          : null,
    ),
    vendor: null,
    status,
    tags,
    categories,
    imageUrl: images[0]?.src ?? null,
    variants,
  };
}

/**
 * Queue (or refresh) a pending offer when a webhook sees a product that is
 * not linked yet. Accepted offers stay accepted; dismissed stay dismissed.
 */
export async function recordInboundProductOffer(input: {
  storeId: string;
  workspaceId: string;
  sellerId: string;
  provider: StoreProvider;
  product: NormalizedExternalProduct;
}): Promise<void> {
  const admin = createApiSupabaseAdminClient();
  const nowIso = new Date().toISOString();

  const { data: existing } = await untyped(admin)
    .from("store_inbound_offers")
    .select("id, status")
    .eq("store_id", input.storeId)
    .eq("external_product_id", input.product.externalId)
    .maybeSingle();

  if (existing?.status === "accepted" || existing?.status === "dismissed") {
    return;
  }

  // Suppress self-echo offers when PakCommerce just published a product/variant
  // whose SKU already exists in this workspace.
  const skus = [
    ...new Set(
      (input.product.variants ?? [])
        .map((v) => v.sku?.trim())
        .filter((sku): sku is string => Boolean(sku)),
    ),
  ];
  if (skus.length > 0 && !existing) {
    const { data: matchingVariants } = await untyped(admin)
      .from("product_variants")
      .select("id")
      .eq("workspace_id", input.workspaceId)
      .in("sku", skus)
      .limit(1);
    if (Array.isArray(matchingVariants) && matchingVariants.length > 0) {
      return;
    }
  }

  const row = {
    store_id: input.storeId,
    workspace_id: input.workspaceId,
    seller_id: input.sellerId,
    provider: input.provider,
    external_product_id: input.product.externalId,
    title: input.product.title.slice(0, 240),
    image_url: input.product.imageUrl,
    snapshot: input.product,
    status: "pending" as const,
    offered_at: nowIso,
  };

  if (existing?.id) {
    await untyped(admin)
      .from("store_inbound_offers")
      .update({
        title: row.title,
        image_url: row.image_url,
        snapshot: row.snapshot,
        offered_at: nowIso,
      })
      .eq("id", existing.id);
    return;
  }

  const { error: insertErr } = await untyped(admin).from("store_inbound_offers").insert(row);
  if (insertErr) {
    // Concurrent webhook race (e.g. products/create + products/update within ms):
    // refresh the pending row instead of failing.
    if (insertErr.code === "23505") {
      await untyped(admin)
        .from("store_inbound_offers")
        .update({
          title: row.title,
          image_url: row.image_url,
          snapshot: row.snapshot,
          offered_at: nowIso,
        })
        .eq("store_id", input.storeId)
        .eq("external_product_id", input.product.externalId)
        .eq("status", "pending");
      return;
    }
    throw new Error(insertErr.message, { cause: insertErr });
  }
}

export async function listInboundOffers(
  auth: SellerContext,
  workspaceId: string,
): Promise<StoreInboundOffer[]> {
  const { data, error } = await untyped(auth.db)
    .from("store_inbound_offers")
    .select(OFFER_COLUMNS)
    .eq("workspace_id", workspaceId)
    .eq("status", "pending")
    .order("offered_at", { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message, { cause: error });

  const rows = (data ?? []) as OfferRow[];
  if (rows.length === 0) return [];

  const storeIds = [...new Set(rows.map((r) => r.store_id))];
  const { data: stores } = await untyped(auth.db)
    .from("connected_stores")
    .select("id, name")
    .eq("workspace_id", workspaceId)
    .in("id", storeIds);
  const nameById = new Map(
    ((stores ?? []) as Array<{ id: string; name: string }>).map((s) => [s.id, s.name]),
  );

  return rows.map((row) => mapOffer(row, nameById.get(row.store_id) ?? "Store"));
}

export async function dismissInboundOffer(
  auth: SellerContext,
  workspaceId: string,
  offerId: string,
): Promise<StoreInboundOffer> {
  const nowIso = new Date().toISOString();
  const { data, error } = await untyped(auth.db)
    .from("store_inbound_offers")
    .update({ status: "dismissed", decided_at: nowIso })
    .eq("id", offerId)
    .eq("workspace_id", workspaceId)
    .eq("status", "pending")
    .select(OFFER_COLUMNS)
    .maybeSingle();
  if (error) throw new Error(error.message, { cause: error });
  if (!data) throw new NotFoundError("That product offer is gone or already decided.");

  const row = data as OfferRow;
  const { data: store } = await untyped(auth.db)
    .from("connected_stores")
    .select("name")
    .eq("id", row.store_id)
    .maybeSingle();
  return mapOffer(row, (store as { name?: string } | null)?.name ?? "Store");
}

async function resolveProductForAccept(
  auth: SellerContext,
  row: OfferRow,
): Promise<NormalizedExternalProduct> {
  const snapshot = row.snapshot as NormalizedExternalProduct;
  // Verify seller ownership via RLS using only non-secret columns
  // (`credentials_secret_id` SELECT is revoked from `authenticated` by Vault migration).
  const { data: store, error: storeErr } = await untyped(auth.db)
    .from("connected_stores")
    .select("id, workspace_id, store_url, provider")
    .eq("id", row.store_id)
    .eq("workspace_id", row.workspace_id)
    .maybeSingle();
  if (storeErr) throw new Error(storeErr.message, { cause: storeErr });
  if (!store) throw new NotFoundError("Store not found.");

  const storeRow = store as {
    id: string;
    workspace_id: string;
    store_url: string;
    provider: StoreProvider;
  };

  // Load Vault secret reference using the server-only admin client.
  const admin = createApiSupabaseAdminClient();
  const { data: secretRow } = await untyped(admin)
    .from("connected_stores")
    .select("credentials_secret_id")
    .eq("id", storeRow.id)
    .eq("workspace_id", storeRow.workspace_id)
    .maybeSingle();
  const credentialsSecretId = (secretRow as { credentials_secret_id?: string | null } | null)
    ?.credentials_secret_id ?? null;

  if (credentialsSecretId) {
    try {
      const credentials = await readStoreCredentialsSecret(credentialsSecretId);
      const connector = createStoreConnector(
        storeRow.store_url,
        credentials,
        fetch,
        storeRow.provider === "shopify"
          ? buildShopifyConnectorOptions(storeRow.id, storeRow.workspace_id)
          : undefined,
      );

      // Prefer single-product fetch (avoids pulling 200 products & misses #201+).
      if (connector.fetchProductById) {
        const single = await connector.fetchProductById(row.external_product_id);
        if (single && single.variants.length > 0) return single;
      } else {
        const products = await connector.fetchProducts({ limit: 200 });
        const live = products.find((p) => p.externalId === row.external_product_id);
        if (live && live.variants.length > 0) return live;
      }

      if (
        snapshot &&
        Array.isArray(snapshot.variants) &&
        snapshot.variants.length === 0 &&
        connector.fetchVariants
      ) {
        const variants = await connector.fetchVariants(row.external_product_id);
        if (variants.length > 0) {
          return {
            externalId: row.external_product_id,
            title: snapshot.title || row.title,
            description: snapshot.description ?? null,
            vendor: snapshot.vendor ?? null,
            status: snapshot.status ?? "active",
            tags: snapshot.tags ?? [],
            categories: snapshot.categories ?? [],
            imageUrl: snapshot.imageUrl ?? row.image_url,
            variants,
          };
        }
      }
    } catch {
      // Fall through to snapshot.
    }
  }

  if (
    snapshot &&
    typeof snapshot.externalId === "string" &&
    Array.isArray(snapshot.variants) &&
    snapshot.variants.length > 0
  ) {
    return snapshot as NormalizedExternalProduct;
  }

  throw new ValidationError(
    "Could not load that product from the store. Try Import products on the store instead.",
  );
}

export async function acceptInboundOffer(
  auth: SellerContext,
  workspaceId: string,
  offerId: string,
): Promise<{ offer: StoreInboundOffer; outcome: "created" | "updated" | "skipped" }> {
  const { data: existing, error: fetchErr } = await untyped(auth.db)
    .from("store_inbound_offers")
    .select(OFFER_COLUMNS)
    .eq("id", offerId)
    .eq("workspace_id", workspaceId)
    .eq("status", "pending")
    .maybeSingle();
  if (fetchErr) throw new Error(fetchErr.message, { cause: fetchErr });
  if (!existing) throw new NotFoundError("That product offer is gone or already decided.");

  const row = existing as OfferRow;
  const product = await resolveProductForAccept(auth, row);

  let outcome: "created" | "updated" | "skipped";
  try {
    outcome = await importNormalizedExternalProduct(
      auth,
      row.workspace_id,
      row.store_id,
      product,
    );
  } catch (error) {
    if (error instanceof ConflictError) throw error;
    throw error;
  }

  const nowIso = new Date().toISOString();
  const { data: updated, error: updErr } = await untyped(auth.db)
    .from("store_inbound_offers")
    .update({ status: "accepted", decided_at: nowIso, snapshot: product })
    .eq("id", row.id)
    .eq("status", "pending")
    .select(OFFER_COLUMNS)
    .maybeSingle();
  if (updErr) throw new Error(updErr.message, { cause: updErr });
  if (!updated) throw new ConflictError("Someone else already decided this product.");

  const { data: store } = await untyped(auth.db)
    .from("connected_stores")
    .select("name")
    .eq("id", row.store_id)
    .maybeSingle();

  return {
    offer: mapOffer(updated as OfferRow, (store as { name?: string } | null)?.name ?? "Store"),
    outcome,
  };
}
