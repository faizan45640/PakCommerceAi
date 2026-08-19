import type { Database } from "@pakcommerce/integrations/supabase";
import type {
  ParsedCreateProductInput,
  ParsedProductSearchQuery,
  Product,
  ProductListItem,
  UpdateProductInput,
} from "@pakcommerce/shared";

import { BadRequestError, NotFoundError, NotImplementedError } from "../lib/http-errors.js";
import type { AuthenticatedContext } from "../middleware/authenticate.js";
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

/**
 * Pagination is offset-based behind an opaque cursor.
 *
 * Opaque so callers cannot depend on the encoding, which lets this become proper
 * keyset pagination later without a contract change. Offset is honest about what
 * it is: fine for a seller's catalogue, and it degrades on very large ones -
 * page 500 makes Postgres walk 12,500 rows to discard them.
 */
function decodeCursor(cursor: string | undefined): number {
  if (!cursor) return 0;

  try {
    const decoded = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    const offset = Number(decoded?.offset);

    if (!Number.isInteger(offset) || offset < 0) throw new Error("bad offset");
    return offset;
  } catch {
    throw new BadRequestError("Invalid cursor.");
  }
}

function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ offset }), "utf8").toString("base64url");
}

export async function createProduct(
  auth: AuthenticatedContext,
  input: ParsedCreateProductInput,
): Promise<Product> {
  if (input.images.length > 0) {
    // Better to refuse than to accept images and silently drop them. The table
    // arrives with the product-images task.
    throw new NotImplementedError(
      "Product images are not supported yet; send an empty images array.",
    );
  }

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

  return getProduct(auth, data);
}

export async function getProduct(auth: AuthenticatedContext, id: string): Promise<Product> {
  const { data, error } = await auth.db
    .from("products")
    .select("*, product_variants(*)")
    .eq("id", id)
    .maybeSingle();

  if (error) throw translatePostgresError(error);
  // Absent and belongs-to-another-seller are indistinguishable here, which is
  // the intended behaviour - RLS filtered it out before we saw it.
  if (!data) throw new NotFoundError("Product not found.");

  const { product_variants: variants, ...row } = data as typeof data & {
    product_variants: Parameters<typeof toProduct>[1];
  };

  return toProduct(row, variants ?? []);
}

export async function listProducts(
  auth: AuthenticatedContext,
  query: ParsedProductSearchQuery,
): Promise<{ items: ProductListItem[]; nextCursor: string | null }> {
  const offset = decodeCursor(query.cursor);
  const sort = SORT_COLUMNS[query.sort];

  let builder = auth.db
    .from("product_list_view")
    .select("*")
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

  // Fetch one extra row: if it comes back there is another page, and we know
  // that without a second COUNT query.
  const { data, error } = await builder
    .order(sort.column, { ascending: sort.ascending })
    .order("id", { ascending: true })
    .range(offset, offset + query.limit);

  if (error) throw translatePostgresError(error);

  const rows = (data ?? []) as unknown as ProductListRow[];
  const hasMore = rows.length > query.limit;

  return {
    items: rows.slice(0, query.limit).map(toProductListItem),
    nextCursor: hasMore ? encodeCursor(offset + query.limit) : null,
  };
}

export async function updateProduct(
  auth: AuthenticatedContext,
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

  return getProduct(auth, id);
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
  auth: AuthenticatedContext,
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

  return getProduct(auth, id);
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
      return new BadRequestError(
        "A product with that slug already exists in this workspace.",
        { constraint: error.details },
      );
    case "23514": // check_violation
      return new BadRequestError(`Rejected by a database constraint: ${error.message}`);
    case "23503": // foreign_key_violation
      return new BadRequestError(
        "The workspace does not exist, or does not belong to you.",
      );
    case "42501": // insufficient_privilege - RLS refused the write
      return new NotFoundError("Product not found.");
    default:
      return Object.assign(new Error(error.message), { cause: error });
  }
}
