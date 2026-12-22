import { createProductInputSchema } from "@pakcommerce/shared/products";
import { z } from "zod";

import type { SellerContext } from "../../../middleware/seller-context.js";
import { createProduct } from "../../../products/product-service.js";
import { getCurrentWorkspace } from "../../../workspaces/workspace-service.js";

export const copilotCreateProductVariantSchema = z.object({
  title: z.string().trim().min(1).max(160).describe("Variant label, e.g. '256GB' or 'Large'"),
  sku: z.string().trim().max(80).nullish().describe("Optional SKU, e.g. 'IPH18PM-256'"),
  pricePkr: z.coerce.number().nonnegative().describe("Variant price in Pakistani Rupees (PKR), e.g. 4000"),
  compareAtPricePkr: z.coerce.number().nonnegative().nullish().describe("Optional crossed-out price in PKR"),
  quantity: z.coerce.number().int().nonnegative().default(0).describe("Initial pieces in stock for this variant"),
  trackInventory: z.boolean().default(true).describe("Whether to track stock quantity for this variant"),
});

export const copilotCreateProductInputSchema = z.object({
  title: z.string().trim().min(1).max(255).describe("Product title, e.g. 'White Shirt'"),
  description: z.string().max(5000).nullish().describe("Optional short product description"),
  status: z
    .enum(["active", "draft", "archived"])
    .default("active")
    .describe("Product status: active = Live, draft = Not listed yet, archived = Hidden"),
  tags: z
    .array(z.string().trim().min(1).max(60))
    .max(25)
    .nullish()
    .describe("Search tags, e.g. ['shirt', 'white', 'large']"),
  categoryIds: z
    .array(z.string().uuid())
    .max(10)
    .nullish()
    .describe("Optional workspace category UUIDs"),
  optionName: z
    .string()
    .trim()
    .max(60)
    .nullish()
    .describe("Option name when there are multiple variants, e.g. 'Storage' or 'Size'"),
  variants: z
    .array(copilotCreateProductVariantSchema)
    .min(1)
    .max(50)
    .describe("One or more variants with price (PKR) and initial stock quantity included"),
});

export type CopilotCreateProductInput = z.infer<typeof copilotCreateProductInputSchema>;

/**
 * Write-Side AI Tool: Atomic Product Creation (Product + Variants + Initial Stock in ONE call).
 *
 * Replaces multi-step product + stock loops so the seller
 * approves a single clear card and everything commits in one atomic transaction.
 */
export function createProductTool(auth: SellerContext) {
  return {
    description:
      "Create a new product together with ALL of its variants, prices (in PKR), initial stock quantities, tags, status (active/draft/archived), and optional categories in ONE single atomic call. Requires seller approval once via Human-in-the-Loop.",
    inputSchema: copilotCreateProductInputSchema,
    needsApproval: true,
    execute: async (input: CopilotCreateProductInput) => {
      const workspace = await getCurrentWorkspace(auth);
      const workspaceId = workspace.id;

      const hasMultipleVariants = input.variants.length > 1;
      const optionName = input.optionName?.trim() || (hasMultipleVariants ? "Option" : null);
      const options = optionName
        ? [
            {
              name: optionName,
              values: [...new Set(input.variants.map((v) => v.title))],
              position: 0,
            },
          ]
        : [];

      const parsed = createProductInputSchema.parse({
        workspaceId,
        title: input.title,
        description: input.description?.trim() || null,
        status: input.status,
        tags: input.tags ?? [],
        categoryIds: input.categoryIds ?? [],
        options,
        variants: input.variants.map((variant, index) => ({
          title: variant.title,
          sku: variant.sku?.trim() || null,
          status: "active",
          price: { amountMinor: Math.round(variant.pricePkr * 100), currency: "PKR" },
          compareAtPrice:
            variant.compareAtPricePkr != null
              ? { amountMinor: Math.round(variant.compareAtPricePkr * 100), currency: "PKR" }
              : null,
          optionValues: optionName ? [{ optionName, value: variant.title }] : [],
          inventory: {
            trackInventory: variant.trackInventory,
            quantityOnHand: variant.trackInventory ? variant.quantity : null,
            lowStockThreshold: null,
            state: !variant.trackInventory
              ? "untracked"
              : variant.quantity === 0
                ? "out_of_stock"
                : "in_stock",
          },
          position: index,
        })),
      });

      const created = await createProduct(auth, parsed);

      return {
        status: "created",
        productId: created.id,
        title: created.title,
        productStatus: created.status,
        variantCount: created.variants.length,
        totalStock: created.variants.reduce((sum, v) => sum + (v.inventory.quantityOnHand ?? 0), 0),
        variants: created.variants.map((v) => ({
          id: v.id,
          title: v.title,
          sku: v.sku,
          pricePkr: v.price.amountMinor / 100,
          quantity: v.inventory.quantityOnHand ?? 0,
          status: v.status,
        })),
      };
    },
  };
}
