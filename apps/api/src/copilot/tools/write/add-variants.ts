import { z } from "zod";

import type { SellerContext } from "../../../middleware/seller-context.js";

export const addVariantItemSchema = z.object({
  title: z.string().trim().min(1).max(160).describe("Variant label, e.g. 'XL' or '1TB' or 'Black / Large'"),
  sku: z.string().trim().max(80).nullish().describe("Optional SKU"),
  pricePkr: z.coerce.number().nonnegative().describe("Variant price in Pakistani Rupees (PKR), e.g. 4000"),
  compareAtPricePkr: z.coerce.number().nonnegative().nullish().describe("Optional crossed-out price in PKR"),
  quantity: z.coerce.number().int().nonnegative().default(0).describe("Initial pieces in stock for this variant"),
  trackInventory: z.boolean().default(true).describe("Whether to track stock quantity for this variant"),
});

export const addProductVariantsInputSchema = z.object({
  productId: z.string().uuid().describe("UUID of the existing product"),
  productTitle: z.string().trim().min(1).max(255).describe("Title of the product for seller confirmation"),
  optionName: z
    .string()
    .trim()
    .max(60)
    .nullish()
    .describe("Option name such as 'Size', 'Color', or 'Storage' (defaults to the product's existing first option)"),
  variants: z
    .array(addVariantItemSchema)
    .min(1)
    .max(50)
    .describe("One or more new variants/sizes to add to this existing product"),
});

export type AddProductVariantsInput = z.infer<typeof addProductVariantsInputSchema>;

type ProductOptionRow = { name: string; values: string[] };

/**
 * Write-Side AI Tool: Add one or more new variants/sizes onto an EXISTING product
 * in one atomic batch with seller Human-in-the-Loop approval.
 */
export function addProductVariantsTool(auth: SellerContext) {
  return {
    description:
      "Add one or more new variants, sizes, colors, or storage options onto an EXISTING product (use createProduct for brand-new products). Requires seller approval once via Human-in-the-Loop.",
    inputSchema: addProductVariantsInputSchema,
    needsApproval: true,
    execute: async ({ productId, productTitle, optionName, variants }: AddProductVariantsInput) => {
      const { data: product, error: prodErr } = await auth.db
        .from("products")
        .select("id, workspace_id, seller_id, title, options")
        .eq("id", productId)
        .maybeSingle();

      if (prodErr) {
        return { status: "error", message: prodErr.message, productId, productTitle };
      }
      if (!product) {
        return { status: "error", message: "Product not found.", productId, productTitle };
      }

      const { data: existingVariants, error: varListErr } = await auth.db
        .from("product_variants")
        .select("position, title")
        .eq("product_id", productId)
        .eq("workspace_id", product.workspace_id);

      if (varListErr) {
        return { status: "error", message: varListErr.message, productId, productTitle };
      }

      const existingRows = (existingVariants ?? []) as Array<{ position: number; title: string }>;
      const maxPos = existingRows.reduce((max, row) => Math.max(max, Number(row.position) || 0), -1);
      const existingOptions = Array.isArray(product.options) ? (product.options as ProductOptionRow[]) : [];
      const resolvedOptionName = optionName?.trim() || existingOptions[0]?.name || null;

      const rowsToInsert = variants.map((variant, index) => ({
        product_id: product.id,
        workspace_id: product.workspace_id,
        title: variant.title,
        sku: variant.sku?.trim() || null,
        status: "active" as const,
        price_amount_minor: Math.round(variant.pricePkr * 100),
        price_currency: "PKR",
        compare_at_price_amount_minor:
          variant.compareAtPricePkr != null ? Math.round(variant.compareAtPricePkr * 100) : null,
        compare_at_price_currency: variant.compareAtPricePkr != null ? "PKR" : null,
        option_values: resolvedOptionName ? [{ optionName: resolvedOptionName, value: variant.title }] : [],
        track_inventory: variant.trackInventory,
        quantity_on_hand: variant.trackInventory ? variant.quantity : null,
        position: maxPos + 1 + index,
      }));

      const { data: inserted, error: insertErr } = await auth.db
        .from("product_variants")
        .insert(rowsToInsert)
        .select("id, title, sku, price_amount_minor, quantity_on_hand, status");

      if (insertErr) {
        return { status: "error", message: insertErr.message, productId, productTitle };
      }

      if (resolvedOptionName) {
        const nextOptions: ProductOptionRow[] = existingOptions.map((opt) => ({
          name: opt.name,
          values: Array.isArray(opt.values) ? [...opt.values] : [],
        }));
        const target = nextOptions.find((opt) => opt.name.toLowerCase() === resolvedOptionName.toLowerCase());
        const newValues = variants.map((v) => v.title);
        if (target) {
          for (const val of newValues) {
            if (!target.values.includes(val)) target.values.push(val);
          }
        } else {
          nextOptions.push({ name: resolvedOptionName, values: [...new Set(newValues)] });
        }
        await auth.db
          .from("products")
          .update({ options: nextOptions })
          .eq("id", product.id)
          .eq("workspace_id", product.workspace_id);
      }

      const created = (inserted ?? []) as Array<{
        id: string;
        title: string;
        sku: string | null;
        price_amount_minor: number;
        quantity_on_hand: number | null;
        status: string;
      }>;

      return {
        status: "added",
        productId: product.id,
        productTitle: product.title,
        addedCount: created.length,
        variants: created.map((v) => ({
          id: v.id,
          title: v.title,
          sku: v.sku,
          pricePkr: v.price_amount_minor / 100,
          quantity: v.quantity_on_hand ?? 0,
          status: v.status,
        })),
      };
    },
  };
}
