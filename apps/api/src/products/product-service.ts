import type { Database } from "@pakcommerce/integrations/supabase";
import type {
  ApiMeta,
  ParsedCreateProductInput,
  ParsedProductSearchQuery,
  Product,
  ProductListItem,
  UpdateProductInput,
  UpdateProductVariantInput,
} from "@pakcommerce/shared";

import { ConflictError, NotFoundError, ValidationError } from "../lib/http-errors.js";
import { decodePageCursor, encodePageCursor } from "../lib/page-cursor.js";
import type { SellerContext } from "./seller-context.js";
import {
  applyCategorySyncRules,
  pushProductEditsToConnectedStores,
  resolveCategoryNamesForIds,
} from "../stores/channel-control-service.js";
import { notifyStockChanged } from "../stores/stock-events.js";
import { buildSearchText } from "./product-search-text.js";
import type { ProductListRow } from "./product-mapper.js";
import { toProduct, toProductListItem } from "./product-mapper.js";
import { slugifyTitle } from "./product-slug.js";

/**
 * Product reads and writes.
 *
 * Every query here goes through `auth.db`, the request-scoped client carrying the
 * seller's token. That means **no handler filters by seller** - the RLS policies
 * do it inside Postgres. If you ever find yourself adding `.eq("seller_id", ...)`
 * in this file, something has gone wrong upstream: it would mean isolation had
 * quietly become a thing a developer must remember.
 */

/** Sorts that map onto a column of `product_list_view`. */
const SORT_COLUMNS = {
  newest: { column: "created_at", ascending: false },
  updated_desc: { column: "updated_at", ascending: false },
  title_asc: { column: "title", ascending: true },
  title_desc: { column: "title", ascending: false },
  price_asc: { column: "min_price_amount_minor", ascending: true },
  price_desc: { column: "max_price_amount_minor", ascending: false },
  stock_asc: { column: "total_quantity_on_hand", ascending: true },
  stock_desc: { column: "total_quantity_on_hand", ascending: false },
} as const;

export async function createProduct(
  auth: SellerContext,
  input: ParsedCreateProductInput,
): Promise<Product> {
  const slug = input.slug ?? slugifyTitle(input.title);

  const payload = {
    workspace_id: input.workspaceId,
    // From the verified token, never from the request body. The contract's
    // README is explicit: a client sends workspaceId, the backend derives
    // sellerId from authenticated seller context.
    seller_id: auth.sellerId,
    title: input.title,
    slug,
    description: input.description ?? null,
    status: input.status,
    tags: input.tags,
    category_ids: input.categoryIds,
    options: input.options,
    search_text: buildSearchText({
      title: input.title,
      slug,
      description: input.description,
      tags: input.tags,
      options: input.options,
      variants: input.variants,
    }),
    variants: input.variants.map((variant, index) => ({
      title: variant.title,
      sku: variant.sku ?? null,
      barcode: variant.barcode ?? null,
      status: variant.status ?? "active",
      price_amount_minor: variant.price.amountMinor,
      price_currency: variant.price.currency ?? "PKR",
      compare_at_price_amount_minor: variant.compareAtPrice?.amountMinor ?? null,
      compare_at_price_currency: variant.compareAtPrice?.currency ?? null,
      option_values: variant.optionValues ?? [],
      track_inventory: variant.inventory?.trackInventory ?? true,
      quantity_on_hand: variant.inventory?.quantityOnHand ?? null,
      low_stock_threshold: variant.inventory?.lowStockThreshold ?? null,
      position: variant.position ?? index,
    })),
  };

  // One statement, so a failing variant rolls the product back with it.
  const { data, error } = await auth.db.rpc("create_product", { payload });

  if (error) throw translatePostgresError(error);

  const newProductId = data as string;

  if (input.images && input.images.length > 0) {
    const imagesToInsert = input.images.map((img, i) => ({
      product_id: newProductId,
      workspace_id: input.workspaceId,
      seller_id: auth.sellerId,
      url: img.url,
      alt_text: img.altText ?? null,
      position: img.position ?? i,
      is_primary: img.isPrimary ?? (i === 0),
      source: (img.source ?? null) as import("@pakcommerce/integrations/supabase").Json,
    }));
    await auth.db.from("product_images").insert(imagesToInsert);
  }

  const created = await getProduct(auth, newProductId);
  if (input.categoryIds.length > 0) {
    void applyCategorySyncRules(auth, input.workspaceId, newProductId, input.categoryIds);
  }
  return created;
}

export async function getProduct(auth: SellerContext, id: string): Promise<Product> {
  const { data, error } = await auth.db
    .from("products")
    .select("*, product_variants(*), product_images(*)")
    .eq("id", id)
    .maybeSingle();

  if (error) throw translatePostgresError(error);
  // Absent and belongs-to-another-seller are indistinguishable here, which is
  // the intended behaviour - RLS filtered it out before we saw it.
  if (!data) throw new NotFoundError("Product not found.");

  const { product_variants: variants, product_images: images, ...row } = data as typeof data & {
    product_variants: Parameters<typeof toProduct>[1];
    product_images: Parameters<typeof toProduct>[2];
  };

  return toProduct(row, variants ?? [], images ?? []);
}

export async function listProducts(
  auth: SellerContext,
  query: ParsedProductSearchQuery,
): Promise<{ items: ProductListItem[]; meta: ApiMeta; nextCursor: string | null }> {
  const page = decodePageCursor(query.cursor);
  const offset = (page - 1) * query.limit;
  const sort = SORT_COLUMNS[query.sort];

  let builder = auth.db
    .from("product_list_view")
    // `exact` because the envelope requires a real total, not an estimate.
    .select("*", { count: "exact" })
    .eq("workspace_id", query.workspaceId);

  if (query.statuses?.length) builder = builder.in("status", query.statuses);
  if (query.categoryIds?.length) builder = builder.overlaps("category_ids", query.categoryIds);
  if (query.tags?.length) builder = builder.overlaps("tags", query.tags);
  if (query.inventoryStates?.length) {
    builder = builder.overlaps("variant_states", query.inventoryStates);
  }
  if (query.query) {
    // search_text is lowercased when generated, so a case-insensitive contains
    // is enough until a real full-text index exists.
    builder = builder.ilike("search_text", `%${query.query.toLowerCase()}%`);
  }

  const { data, count, error } = await builder
    .order(sort.column, { ascending: sort.ascending })
    // Ties broken by id, or the same row could appear on two pages.
    .order("id", { ascending: true })
    .range(offset, offset + query.limit - 1);

  if (error) throw translatePostgresError(error);

  const total = count ?? 0;
  const rows = (data ?? []) as unknown as ProductListRow[];
  const items = rows.map(toProductListItem);

  if (items.length > 0) {
    const productIds = items.map((item) => item.id);
    const { data: imageRows } = await auth.db
      .from("product_images")
      .select("*")
      .in("product_id", productIds)
      .eq("is_primary", true);

    const imageByProductId = new Map<string, ProductListItem["primaryImage"]>();
    for (const img of imageRows ?? []) {
      imageByProductId.set(img.product_id, {
        id: img.id,
        productId: img.product_id,
        url: img.url,
        altText: img.alt_text ?? null,
        position: img.position,
        isPrimary: img.is_primary,
        source: null,
        createdAt: img.created_at,
        updatedAt: img.updated_at,
      });
    }

    for (const item of items) {
      item.primaryImage = imageByProductId.get(item.id) ?? null;
    }
  }

  return {
    items,
    meta: { page, pageSize: query.limit, total },
    nextCursor: offset + rows.length < total ? encodePageCursor(page + 1) : null,
  };
}

export async function updateProduct(
  auth: SellerContext,
  id: string,
  input: UpdateProductInput,
): Promise<Product> {
  // Read first, so search_text can be rebuilt from the merged product rather
  // than from the patch alone - a title change has to re-index the whole
  // document, not just its own words.
  const current = await getProduct(auth, id);

  const merged = {
    title: input.title ?? current.title,
    slug: input.slug ?? current.slug,
    description: input.description === undefined ? current.description : input.description,
    tags: input.tags ?? current.tags,
    options: input.options ?? current.options,
  };

  const patch: Database["public"]["Tables"]["products"]["Update"] = {
    title: merged.title,
    slug: merged.slug,
    description: merged.description ?? null,
    tags: merged.tags,
    options: merged.options as Database["public"]["Tables"]["products"]["Update"]["options"],
    search_text: buildSearchText({
      ...merged,
      description: merged.description,
      variants: current.variants,
    }),
  };

  if (input.status !== undefined) patch.status = input.status;
  if (input.categoryIds !== undefined) patch.category_ids = input.categoryIds;

  const { data, error } = await auth.db
    .from("products")
    .update(patch)
    .eq("id", id)
    .select("id")
    .maybeSingle();

  if (error) throw translatePostgresError(error);
  if (!data) throw new NotFoundError("Product not found.");

  if (input.images !== undefined) {
    await auth.db.from("product_images").delete().eq("product_id", id);
    if (input.images.length > 0) {
      const existing = await getProduct(auth, id);
      const imagesToInsert = input.images.map((img, i) => ({
        product_id: id,
        workspace_id: existing.workspaceId,
        seller_id: auth.sellerId,
        url: img.url,
        alt_text: img.altText ?? null,
        position: img.position ?? i,
        is_primary: img.isPrimary ?? (i === 0),
        source: (img.source ?? null) as import("@pakcommerce/integrations/supabase").Json,
      }));
      await auth.db.from("product_images").insert(imagesToInsert);
    }
  }

  const updated = await getProduct(auth, id);
  if (input.categoryIds !== undefined && input.categoryIds.length > 0) {
    void applyCategorySyncRules(auth, updated.workspaceId, id, input.categoryIds);
  }
  // Push title, description, status, tag, category, or image edits outbound to enabled connected stores (non-blocking).
  if (
    input.title !== undefined ||
    input.description !== undefined ||
    input.status !== undefined ||
    input.tags !== undefined ||
    input.categoryIds !== undefined ||
    input.images !== undefined
  ) {
    const categories =
      input.categoryIds !== undefined
        ? await resolveCategoryNamesForIds(auth.db, updated.workspaceId, input.categoryIds)
        : undefined;
    const imageUrls =
      input.images !== undefined
        ? updated.images.map((img) => img.url).filter(Boolean)
        : undefined;
    void pushProductEditsToConnectedStores(updated.workspaceId, id, {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.tags !== undefined ? { tags: input.tags } : {}),
      ...(categories !== undefined ? { categories } : {}),
      ...(imageUrls !== undefined ? { imageUrls } : {}),
    });
  }
  return updated;
}

/**
 * Archives rather than deletes.
 *
 * A hard delete cascades to every variant and loses the history that orders and
 * inventory movements will point at. The contract models retirement as
 * `status = 'archived'`, which is reversible and leaves a trail - the same
 * reasoning that left workspaces without a delete policy.
 */
export async function archiveProduct(
  auth: SellerContext,
  id: string,
): Promise<Product> {
  const { data, error } = await auth.db
    .from("products")
    .update({ status: "archived", archived_at: new Date().toISOString() })
    .eq("id", id)
    .select("id")
    .maybeSingle();

  if (error) throw translatePostgresError(error);
  if (!data) throw new NotFoundError("Product not found.");

  const updated = await getProduct(auth, id);
  // Push archive status outbound to all enabled connected stores (non-blocking).
  void pushProductEditsToConnectedStores(updated.workspaceId, id, { status: "archived" });
  return updated;
}

/**
 * Updates an existing variant's editable attributes (title, SKU, barcode, price,
 * compare-at price, low-stock threshold, tracking flag) and optionally sets a
 * new stock quantity through `adjust_stock` so movement audit history stays
 * intact. Price/SKU changes propagate to linked stores automatically.
 */
export async function updateProductVariant(
  auth: SellerContext,
  productId: string,
  variantId: string,
  input: UpdateProductVariantInput,
): Promise<Product> {
  const current = await getProduct(auth, productId);
  const existingVariant = current.variants.find((v) => v.id === variantId);
  if (!existingVariant) throw new NotFoundError("Variant not found.");

  const variantPatch: Database["public"]["Tables"]["product_variants"]["Update"] = {};
  if (input.title !== undefined) variantPatch.title = input.title;
  if (input.sku !== undefined) variantPatch.sku = input.sku ?? null;
  if (input.barcode !== undefined) variantPatch.barcode = input.barcode ?? null;
  if (input.status !== undefined) variantPatch.status = input.status;
  if (input.price !== undefined) {
    variantPatch.price_amount_minor = input.price.amountMinor;
    variantPatch.price_currency = input.price.currency ?? "PKR";
  }
  if (input.compareAtPrice !== undefined) {
    variantPatch.compare_at_price_amount_minor = input.compareAtPrice?.amountMinor ?? null;
    variantPatch.compare_at_price_currency = input.compareAtPrice?.currency ?? null;
  }
  if (input.lowStockThreshold !== undefined) {
    variantPatch.low_stock_threshold = input.lowStockThreshold;
  }

  const wantsStockUpdate =
    input.quantityOnHand !== undefined && input.quantityOnHand !== null;
  const shouldEnableTracking =
    input.trackInventory === true ||
    (wantsStockUpdate && input.trackInventory !== false && !existingVariant.inventory.trackInventory);

  if (input.trackInventory !== undefined || shouldEnableTracking) {
    const nextTrack = shouldEnableTracking ? true : input.trackInventory!;
    variantPatch.track_inventory = nextTrack;
    if (nextTrack && existingVariant.inventory.quantityOnHand === null) {
      variantPatch.quantity_on_hand = 0;
    }
  }

  if (Object.keys(variantPatch).length > 0) {
    const { data, error } = await auth.db
      .from("product_variants")
      .update(variantPatch)
      .eq("id", variantId)
      .eq("product_id", productId)
      .select("id")
      .maybeSingle();
    if (error) throw translatePostgresError(error);
    if (!data) throw new NotFoundError("Variant not found.");
  }

  const effectiveTracking =
    shouldEnableTracking || (input.trackInventory ?? existingVariant.inventory.trackInventory);

  let stockChanged = false;
  if (
    wantsStockUpdate &&
    effectiveTracking &&
    input.quantityOnHand !== existingVariant.inventory.quantityOnHand
  ) {
    const { error: rpcError } = await auth.db.rpc("adjust_stock", {
      p_workspace_id: current.workspaceId,
      p_variant_id: variantId,
      p_target_quantity: input.quantityOnHand!,
      p_reason: "correction",
      p_note: input.stockNote ?? "Updated from product editor",
    });
    if (rpcError) {
      if (rpcError.message === "stock_below_reserved") {
        throw new ValidationError("Stock cannot go below what is already reserved.", {
          quantityOnHand: [
            `${rpcError.details ?? "Some"} units are reserved for orders. Stock cannot be set below that.`,
          ],
        });
      }
      if (rpcError.message !== "stock_unchanged") {
        throw translatePostgresError(rpcError);
      }
    } else {
      stockChanged = true;
    }
  }

  const updated = await getProduct(auth, productId);

  // Rebuild search_text when title or SKU changed so catalog search stays current.
  if (input.title !== undefined || input.sku !== undefined || input.barcode !== undefined) {
    await auth.db
      .from("products")
      .update({
        search_text: buildSearchText({
          title: updated.title,
          slug: updated.slug,
          description: updated.description,
          tags: updated.tags,
          options: updated.options,
          variants: updated.variants,
        }),
      })
      .eq("id", productId);
  }

  if (input.price !== undefined || input.sku !== undefined) {
    void pushProductEditsToConnectedStores(updated.workspaceId, productId, {
      variants: [
        {
          variantId,
          ...(input.price !== undefined ? { priceAmountMinor: input.price.amountMinor } : {}),
          ...(input.sku !== undefined ? { sku: input.sku ?? null } : {}),
        },
      ],
    });
  }

  if (stockChanged) {
    void notifyStockChanged({
      workspaceId: updated.workspaceId,
      variantIds: [variantId],
      triggeredBy: "adjustment",
    });
  }

  return updated;
}

/**
 * Turns a Postgres failure into something a caller can act on.
 *
 * Constraint names are the project's own vocabulary, so a violation can be
 * reported as a specific 400 instead of a generic 500. Anything unrecognised is
 * re-thrown untouched and becomes a 500 - guessing at an unknown database error
 * would hide real bugs.
 */
function translatePostgresError(error: { code?: string; message: string; details?: string }) {
  switch (error.code) {
    case "23505": // unique_violation
      // A real 409: the request is well-formed and collides with stored data.
      return new ConflictError("That slug or SKU is already used in this workspace.", {
        slug: ["Already used in this workspace."],
      });
    case "23514": // check_violation
      return new ValidationError("Rejected by a database constraint.", {
        _: [error.message],
      });
    case "23503": // foreign_key_violation
      return new ValidationError("Unknown workspace.", {
        workspaceId: ["The workspace does not exist, or does not belong to you."],
      });
    case "42501": // insufficient_privilege - RLS refused the write
      return new NotFoundError("Product not found.");
    default:
      return Object.assign(new Error(error.message), { cause: error });
  }
}
