import { ConflictError, NotFoundError, ValidationError } from "../lib/http-errors.js";
import { createApiSupabaseAdminClient } from "../lib/supabase.js";
import type { SellerContext } from "../middleware/seller-context.js";
import { createProduct } from "../products/product-service.js";
import { publishProductToStore } from "./channel-control-service.js";
import { enqueueStockPush } from "./outbound-sync.js";
import { setStoreStock } from "./store-stock.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function untyped(client: unknown): any {
  return client;
}

interface ShareRow {
  id: string;
  owner_workspace_id: string;
  owner_seller_id: string;
  partner_email: string;
  permission: "view_only" | "auto_sync";
  category_id: string | null;
  product_id: string | null;
  revoked_at: string | null;
}

interface PartnerProductRow {
  id: string;
  workspace_id: string;
  title: string;
  description: string | null;
  status: "active" | "draft" | "archived";
  tags: string[] | null;
  category_ids: string[];
}

interface PartnerVariantRow {
  id: string;
  product_id: string;
  title: string;
  sku: string | null;
  price_amount_minor: number;
  compare_at_price_amount_minor: number | null;
  quantity_on_hand: number | null;
  track_inventory: boolean;
  position: number;
}

interface PartnerImageRow {
  product_id: string;
  url: string;
  alt_text: string | null;
  position: number;
  is_primary: boolean;
}

export interface PartnerCatalogProduct {
  id: string;
  title: string;
  description: string | null;
  status: "active" | "draft" | "archived";
  tags: string[];
  imageUrl: string | null;
  linkedPartnerProductId: string | null;
  variants: Array<{
    id: string;
    title: string;
    sku: string | null;
    priceAmountMinor: number;
    compareAtPriceAmountMinor: number | null;
    quantityOnHand: number | null;
    trackInventory: boolean;
  }>;
}

export interface PartnerCatalogShare {
  shareId: string;
  ownerWorkspaceId: string;
  permission: "view_only" | "auto_sync";
  productId: string | null;
  categoryId: string | null;
  products: PartnerCatalogProduct[];
}

async function currentPartnerEmail(auth: SellerContext): Promise<string> {
  const admin = createApiSupabaseAdminClient();
  const { data, error } = await admin.auth.admin.getUserById(auth.sellerId);
  const email = data.user?.email?.trim().toLowerCase();
  if (error || !email) {
    throw new ValidationError("Could not resolve the signed-in partner email.");
  }
  return email;
}

async function loadShareForPartner(
  auth: SellerContext,
  shareId: string,
  email: string,
): Promise<ShareRow> {
  const { data, error } = await untyped(auth.db)
    .from("partner_catalog_shares")
    .select(
      "id, owner_workspace_id, owner_seller_id, partner_email, permission, category_id, product_id, revoked_at",
    )
    .eq("id", shareId)
    .is("revoked_at", null)
    .maybeSingle();
  if (error) throw new Error(error.message, { cause: error });
  const share = data as ShareRow | null;
  if (!share || share.partner_email.trim().toLowerCase() !== email) {
    throw new NotFoundError("Partner catalog share not found.");
  }
  return share;
}

function shareCoversProduct(share: ShareRow, product: PartnerProductRow): boolean {
  if (share.product_id && share.product_id !== product.id) return false;
  if (share.category_id && !(product.category_ids ?? []).includes(share.category_id)) {
    return false;
  }
  return product.workspace_id === share.owner_workspace_id;
}

async function recordPartnerAccess(params: {
  share: ShareRow;
  partnerWorkspaceId: string;
  partnerSellerId: string;
  partnerEmail: string;
  action: "view_catalog" | "import_product" | "publish_product";
  productId: string | null;
}): Promise<void> {
  const admin = createApiSupabaseAdminClient();
  try {
    if (params.action === "view_catalog") {
      const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
      const { data: recent } = await untyped(admin)
        .from("partner_access_log")
        .select("id")
        .eq("share_id", params.share.id)
        .eq("partner_workspace_id", params.partnerWorkspaceId)
        .eq("action", "view_catalog")
        .gte("created_at", since)
        .limit(1);
      if (recent && recent.length > 0) return;
    }

    await untyped(admin).from("partner_access_log").insert({
      share_id: params.share.id,
      owner_workspace_id: params.share.owner_workspace_id,
      owner_seller_id: params.share.owner_seller_id,
      partner_workspace_id: params.partnerWorkspaceId,
      partner_seller_id: params.partnerSellerId,
      partner_email: params.partnerEmail,
      action: params.action,
      product_id: params.productId,
    });
  } catch (error) {
    console.warn("[partner] Could not record partner access:", error);
  }
}

/** Shared catalogs visible to the signed-in partner (via RLS + email match). */
export async function getPartnerCatalog(
  auth: SellerContext,
  workspaceId: string,
): Promise<PartnerCatalogShare[]> {
  const email = await currentPartnerEmail(auth);

  const { data: sharesData, error } = await untyped(auth.db)
    .from("partner_catalog_shares")
    .select(
      "id, owner_workspace_id, owner_seller_id, partner_email, permission, category_id, product_id, revoked_at",
    )
    .is("revoked_at", null)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message, { cause: error });

  const shares = ((sharesData ?? []) as ShareRow[]).filter(
    (share) => share.partner_email.trim().toLowerCase() === email,
  );
  if (shares.length === 0) return [];

  const { data: linkRows } = await untyped(auth.db)
    .from("partner_catalog_links")
    .select("share_id, owner_product_id, partner_product_id")
    .eq("partner_workspace_id", workspaceId)
    .eq("partner_seller_id", auth.sellerId);
  const linkedByShareProduct = new Map<string, string>();
  for (const link of (linkRows ?? []) as Array<{
    share_id: string;
    owner_product_id: string;
    partner_product_id: string;
  }>) {
    linkedByShareProduct.set(`${link.share_id}:${link.owner_product_id}`, link.partner_product_id);
  }

  const results: PartnerCatalogShare[] = [];

  for (const share of shares) {
    let productQuery = untyped(auth.db)
      .from("products")
      .select("id, workspace_id, title, description, status, tags, category_ids")
      .eq("workspace_id", share.owner_workspace_id);
    if (share.product_id) {
      productQuery = productQuery.eq("id", share.product_id);
    } else if (share.category_id) {
      productQuery = productQuery.contains("category_ids", [share.category_id]);
    }
    const { data: productRows, error: prodErr } = await productQuery;
    if (prodErr) throw new Error(prodErr.message, { cause: prodErr });

    const products = (productRows ?? []) as PartnerProductRow[];
    const productIds = products.map((p) => p.id);
    const variantsByProduct = new Map<string, PartnerVariantRow[]>();
    const imageByProduct = new Map<string, string>();

    if (productIds.length > 0) {
      const [{ data: variantRows }, { data: imageRows }] = await Promise.all([
        untyped(auth.db)
          .from("product_variants")
          .select(
            "id, product_id, title, sku, price_amount_minor, compare_at_price_amount_minor, quantity_on_hand, track_inventory, position",
          )
          .in("product_id", productIds)
          .order("position", { ascending: true }),
        untyped(auth.db)
          .from("product_images")
          .select("product_id, url, alt_text, position, is_primary")
          .in("product_id", productIds)
          .order("position", { ascending: true }),
      ]);

      for (const variant of (variantRows ?? []) as PartnerVariantRow[]) {
        const list = variantsByProduct.get(variant.product_id) ?? [];
        list.push(variant);
        variantsByProduct.set(variant.product_id, list);
      }
      for (const image of (imageRows ?? []) as PartnerImageRow[]) {
        if (!imageByProduct.has(image.product_id)) {
          imageByProduct.set(image.product_id, image.url);
        }
        if (image.is_primary) {
          imageByProduct.set(image.product_id, image.url);
        }
      }
    }

    results.push({
      shareId: share.id,
      ownerWorkspaceId: share.owner_workspace_id,
      permission: share.permission,
      productId: share.product_id,
      categoryId: share.category_id,
      products: products.map((product) => ({
        id: product.id,
        title: product.title,
        description: product.description,
        status: product.status,
        tags: product.tags ?? [],
        imageUrl: imageByProduct.get(product.id) ?? null,
        linkedPartnerProductId: linkedByShareProduct.get(`${share.id}:${product.id}`) ?? null,
        variants: (variantsByProduct.get(product.id) ?? []).map((variant) => ({
          id: variant.id,
          title: variant.title,
          sku: variant.sku,
          priceAmountMinor: variant.price_amount_minor,
          compareAtPriceAmountMinor: variant.compare_at_price_amount_minor,
          quantityOnHand: variant.quantity_on_hand,
          trackInventory: variant.track_inventory,
        })),
      })),
    });

    await recordPartnerAccess({
      share,
      partnerWorkspaceId: workspaceId,
      partnerSellerId: auth.sellerId,
      partnerEmail: email,
      action: "view_catalog",
      productId: share.product_id,
    });
  }

  return results;
}

/** Clones a shared product into the partner workspace, links variants, optionally publishes to a store. */
export async function importPartnerProduct(
  auth: SellerContext,
  input: { workspaceId: string; shareId: string; productId: string; storeId?: string },
): Promise<{ partnerProductId: string; created: boolean; publishedStoreId: string | null }> {
  const email = await currentPartnerEmail(auth);
  const share = await loadShareForPartner(auth, input.shareId, email);

  if (share.permission !== "auto_sync") {
    throw new ValidationError(
      "This share is view-only. Ask the owner for auto-sync permission to import or publish.",
    );
  }

  const { data: workspace, error: wsErr } = await auth.db
    .from("workspaces")
    .select("id")
    .eq("id", input.workspaceId)
    .maybeSingle();
  if (wsErr) throw new Error(wsErr.message, { cause: wsErr });
  if (!workspace) throw new NotFoundError("Workspace not found.");

  const { data: sourceProductData, error: prodErr } = await untyped(auth.db)
    .from("products")
    .select("id, workspace_id, title, description, status, tags, category_ids")
    .eq("id", input.productId)
    .maybeSingle();
  if (prodErr) throw new Error(prodErr.message, { cause: prodErr });
  const sourceProduct = sourceProductData as PartnerProductRow | null;
  if (!sourceProduct) throw new NotFoundError("Shared product not found.");
  if (!shareCoversProduct(share, sourceProduct)) {
    throw new NotFoundError("This product is not covered by the selected partner share.");
  }

  const admin = createApiSupabaseAdminClient();

  const { data: existingLinks } = await untyped(admin)
    .from("partner_catalog_links")
    .select("partner_product_id")
    .eq("share_id", share.id)
    .eq("partner_workspace_id", input.workspaceId)
    .eq("owner_product_id", sourceProduct.id)
    .limit(1);

  const existingLink = ((existingLinks ?? []) as Array<{ partner_product_id: string }>)[0];
  if (existingLink) {
    let publishedStoreId: string | null = null;
    if (input.storeId) {
      try {
        await publishProductToStore(
          auth,
          input.workspaceId,
          existingLink.partner_product_id,
          input.storeId,
        );
        publishedStoreId = input.storeId;
        await recordPartnerAccess({
          share,
          partnerWorkspaceId: input.workspaceId,
          partnerSellerId: auth.sellerId,
          partnerEmail: email,
          action: "publish_product",
          productId: existingLink.partner_product_id,
        });
      } catch (error) {
        if (!(error instanceof ConflictError)) throw error;
      }
    }
    return {
      partnerProductId: existingLink.partner_product_id,
      created: false,
      publishedStoreId,
    };
  }

  // BUG #2 fix: if this owner product was previously imported under an earlier
  // (e.g. revoked) share, re-link the new share to the existing partner copy
  // instead of hitting a 409 slug/SKU conflict on createProduct().
  const { data: priorLinks } = await untyped(admin)
    .from("partner_catalog_links")
    .select(
      "owner_variant_id, partner_product_id, partner_variant_id",
    )
    .eq("owner_workspace_id", share.owner_workspace_id)
    .eq("partner_workspace_id", input.workspaceId)
    .eq("owner_product_id", sourceProduct.id);
  const priorLinkRows = (priorLinks ?? []) as Array<{
    owner_variant_id: string;
    partner_product_id: string;
    partner_variant_id: string;
  }>;
  if (priorLinkRows.length > 0) {
    const existingPartnerProductId = priorLinkRows[0]!.partner_product_id;
    const seenOwnerVariants = new Set<string>();
    const relinkRows = priorLinkRows
      .filter((row) => {
        if (seenOwnerVariants.has(row.owner_variant_id)) return false;
        seenOwnerVariants.add(row.owner_variant_id);
        return true;
      })
      .map((row) => ({
        share_id: share.id,
        owner_workspace_id: share.owner_workspace_id,
        owner_seller_id: share.owner_seller_id,
        owner_product_id: sourceProduct.id,
        owner_variant_id: row.owner_variant_id,
        partner_workspace_id: input.workspaceId,
        partner_seller_id: auth.sellerId,
        partner_product_id: row.partner_product_id,
        partner_variant_id: row.partner_variant_id,
      }));
    const { error: relinkErr } = await untyped(admin)
      .from("partner_catalog_links")
      .insert(relinkRows);
    if (relinkErr && relinkErr.code !== "23505") {
      throw new Error(relinkErr.message, { cause: relinkErr });
    }
    await propagatePartnerStock(
      share.owner_workspace_id,
      relinkRows.map((row) => row.owner_variant_id),
    );

    await recordPartnerAccess({
      share,
      partnerWorkspaceId: input.workspaceId,
      partnerSellerId: auth.sellerId,
      partnerEmail: email,
      action: "import_product",
      productId: sourceProduct.id,
    });

    let publishedStoreId: string | null = null;
    if (input.storeId) {
      try {
        await publishProductToStore(
          auth,
          input.workspaceId,
          existingPartnerProductId,
          input.storeId,
        );
        publishedStoreId = input.storeId;
        await recordPartnerAccess({
          share,
          partnerWorkspaceId: input.workspaceId,
          partnerSellerId: auth.sellerId,
          partnerEmail: email,
          action: "publish_product",
          productId: existingPartnerProductId,
        });
      } catch (error) {
        if (!(error instanceof ConflictError)) throw error;
      }
    }
    return {
      partnerProductId: existingPartnerProductId,
      created: false,
      publishedStoreId,
    };
  }

  const [{ data: sourceVariantsData }, { data: sourceImagesData }] = await Promise.all([
    untyped(auth.db)
      .from("product_variants")
      .select(
        "id, product_id, title, sku, price_amount_minor, compare_at_price_amount_minor, quantity_on_hand, track_inventory, position",
      )
      .eq("product_id", sourceProduct.id)
      .order("position", { ascending: true }),
    untyped(auth.db)
      .from("product_images")
      .select("product_id, url, alt_text, position, is_primary")
      .eq("product_id", sourceProduct.id)
      .order("position", { ascending: true }),
  ]);

  const sourceVariants = (sourceVariantsData ?? []) as PartnerVariantRow[];
  if (sourceVariants.length === 0) {
    throw new ValidationError("The shared product has no variants to import.");
  }
  const sourceImages = (sourceImagesData ?? []) as PartnerImageRow[];

  const created = await createProduct(auth, {
    workspaceId: input.workspaceId,
    title: sourceProduct.title,
    description: sourceProduct.description,
    status: sourceProduct.status === "active" ? "active" : "draft",
    tags: sourceProduct.tags ?? [],
    categoryIds: [],
    options: [],
    images: sourceImages.map((image) => ({
      url: image.url,
      altText: image.alt_text,
      position: image.position,
      isPrimary: image.is_primary,
      source: null,
    })),
    variants: sourceVariants.map((variant, index) => ({
      title: variant.title,
      sku: variant.sku,
      barcode: null,
      price: { amountMinor: variant.price_amount_minor, currency: "PKR" },
      compareAtPrice:
        variant.compare_at_price_amount_minor !== null
          ? { amountMinor: variant.compare_at_price_amount_minor, currency: "PKR" }
          : null,
      costPrice: null,
      optionValues: [],
      quantityOnHand: variant.track_inventory ? (variant.quantity_on_hand ?? 0) : null,
      trackInventory: variant.track_inventory,
      lowStockThreshold: 3,
      position: index,
      status: "active",
    })),
  });

  const links = sourceVariants
    .map((sourceVariant, index) => {
      const partnerVariant = created.variants[index];
      if (!partnerVariant) return null;
      return {
        share_id: share.id,
        owner_workspace_id: share.owner_workspace_id,
        owner_seller_id: share.owner_seller_id,
        owner_product_id: sourceProduct.id,
        owner_variant_id: sourceVariant.id,
        partner_workspace_id: input.workspaceId,
        partner_seller_id: auth.sellerId,
        partner_product_id: created.id,
        partner_variant_id: partnerVariant.id,
      };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null);

  if (links.length > 0) {
    const { error: linkErr } = await untyped(admin).from("partner_catalog_links").insert(links);
    if (linkErr) throw new Error(linkErr.message, { cause: linkErr });
  }

  // BUG #1 fix: createProduct leaves quantity_on_hand null, so seed the partner's
  // initial tracked stock directly from the owner's variants via setStoreStock.
  for (let index = 0; index < sourceVariants.length; index += 1) {
    const sourceVariant = sourceVariants[index]!;
    const partnerVariant = created.variants[index];
    if (!partnerVariant || !sourceVariant.track_inventory || sourceVariant.quantity_on_hand === null) {
      continue;
    }
    try {
      await setStoreStock({
        workspaceId: input.workspaceId,
        variantId: partnerVariant.id,
        targetQuantity: sourceVariant.quantity_on_hand,
        performedBy: auth.sellerId,
        note: "Initial stock copied from shared partner catalog",
        reason: "correction",
        ensureTracked: true,
      });
    } catch (error) {
      console.warn("[partner] Could not seed initial partner stock:", error);
    }
  }

  await recordPartnerAccess({
    share,
    partnerWorkspaceId: input.workspaceId,
    partnerSellerId: auth.sellerId,
    partnerEmail: email,
    action: "import_product",
    productId: sourceProduct.id,
  });

  let publishedStoreId: string | null = null;
  if (input.storeId) {
    try {
      await publishProductToStore(auth, input.workspaceId, created.id, input.storeId);
      publishedStoreId = input.storeId;
      await recordPartnerAccess({
        share,
        partnerWorkspaceId: input.workspaceId,
        partnerSellerId: auth.sellerId,
        partnerEmail: email,
        action: "publish_product",
        productId: created.id,
      });
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
    }
  }

  return { partnerProductId: created.id, created: true, publishedStoreId };
}

/**
 * Propagates owner stock changes to partner copies linked via `auto_sync`
 * shares. Revoked shares and `view_only` shares are skipped.
 */
export async function propagatePartnerStock(
  workspaceId: string,
  variantIds: string[],
): Promise<void> {
  const uniqueIds = [...new Set(variantIds)];
  if (uniqueIds.length === 0) return;

  const admin = createApiSupabaseAdminClient();
  const { data: linkRows } = await untyped(admin)
    .from("partner_catalog_links")
    .select(
      "share_id, owner_variant_id, partner_workspace_id, partner_seller_id, partner_variant_id",
    )
    .eq("owner_workspace_id", workspaceId)
    .in("owner_variant_id", uniqueIds);
  const links = (linkRows ?? []) as Array<{
    share_id: string;
    owner_variant_id: string;
    partner_workspace_id: string;
    partner_seller_id: string;
    partner_variant_id: string;
  }>;
  if (links.length === 0) return;

  const shareIds = [...new Set(links.map((link) => link.share_id))];
  const { data: shareRows } = await untyped(admin)
    .from("partner_catalog_shares")
    .select("id, permission, revoked_at")
    .in("id", shareIds);
  const validShareIds = new Set(
    ((shareRows ?? []) as Array<{
      id: string;
      permission: string;
      revoked_at: string | null;
    }>)
      .filter((share) => share.permission === "auto_sync" && share.revoked_at === null)
      .map((share) => share.id),
  );

  const ownerVariantIds = [...new Set(links.map((link) => link.owner_variant_id))];
  const { data: ownerVariantRows } = await untyped(admin)
    .from("product_variants")
    .select("id, quantity_on_hand, track_inventory")
    .in("id", ownerVariantIds);
  const ownerQtyById = new Map(
    ((ownerVariantRows ?? []) as Array<{
      id: string;
      quantity_on_hand: number | null;
      track_inventory: boolean;
    }>).map((variant) => [
      variant.id,
      variant.track_inventory && variant.quantity_on_hand !== null
        ? variant.quantity_on_hand
        : null,
    ]),
  );

  for (const link of links) {
    if (!validShareIds.has(link.share_id)) continue;
    const ownerQty = ownerQtyById.get(link.owner_variant_id);
    if (ownerQty === undefined || ownerQty === null) continue;
    try {
      const result = await setStoreStock({
        workspaceId: link.partner_workspace_id,
        variantId: link.partner_variant_id,
        targetQuantity: ownerQty,
        performedBy: link.partner_seller_id,
        note: "Synced from shared partner catalog",
        reason: "correction",
        ensureTracked: true,
      });
      if (result.applied) {
        void enqueueStockPush({
          workspaceId: link.partner_workspace_id,
          variantIds: [link.partner_variant_id],
          triggeredBy: "manual",
        }).catch((err) => console.warn("[partner] Outbound stock push warning:", err));
      }
    } catch (error) {
      console.warn("[partner] Could not propagate stock to partner copy:", error);
    }
  }
}

/** Recent partner access events for shares owned by this workspace. */
export async function listPartnerAccessLog(auth: SellerContext, workspaceId: string) {
  const { data, error } = await untyped(auth.db)
    .from("partner_access_log")
    .select(
      "id, share_id, owner_workspace_id, partner_workspace_id, partner_seller_id, partner_email, action, product_id, created_at",
    )
    .eq("owner_workspace_id", workspaceId)
    .order("created_at", { ascending: false })
    .limit(25);
  if (error) throw new Error(error.message, { cause: error });
  return (data ?? []) as Array<{
    id: string;
    share_id: string;
    owner_workspace_id: string;
    partner_workspace_id: string;
    partner_seller_id: string;
    partner_email: string;
    action: "view_catalog" | "import_product" | "publish_product";
    product_id: string | null;
    created_at: string;
  }>;
}
