import { z } from "zod";

export const storeProviderValues = ["shopify", "woocommerce", "mock"] as const;
export const storeProviderSchema = z.enum(storeProviderValues);
export type StoreProvider = z.infer<typeof storeProviderSchema>;

export const storeStatusValues = ["connected", "error", "disconnected"] as const;
export const storeStatusSchema = z.enum(storeStatusValues);
export type StoreStatus = z.infer<typeof storeStatusSchema>;

export const syncRunStatusValues = ["running", "succeeded", "partial", "failed"] as const;
export const syncRunStatusSchema = z.enum(syncRunStatusValues);
export type SyncRunStatus = z.infer<typeof syncRunStatusSchema>;

const httpsUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .transform((value) => {
    const withScheme = /^https?:\/\//i.test(value) ? value : `https://${value}`;
    return withScheme.replace(/\/+$/, "");
  })
  .refine(
    (value) => {
      try {
        const parsed = new URL(value);
        return parsed.protocol === "https:";
      } catch {
        return false;
      }
    },
    { message: "Store URL must be a valid HTTPS address." },
  );

export const shopifyGrantTypeValues = ["static", "oauth", "client_credentials"] as const;
export const shopifyGrantTypeSchema = z.enum(shopifyGrantTypeValues);
export type ShopifyGrantType = z.infer<typeof shopifyGrantTypeSchema>;

export const shopifyCredentialsSchema = z.object({
  accessToken: z.string().trim().min(8, "Access token is required.").max(500),
  apiVersion: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}$/, "API version must look like 2026-01.")
    .default("2026-01"),
  /** 2026 expiring offline/online tokens: optional refresh token & ISO expiry timestamp. */
  refreshToken: z.string().trim().min(1).max(500).nullable().optional(),
  expiresAt: z.string().trim().min(1).max(64).nullable().optional(),
  grantType: shopifyGrantTypeSchema.optional(),
  scopes: z.string().trim().max(500).nullable().optional(),
});
export type ShopifyCredentials = z.infer<typeof shopifyCredentialsSchema>;

export const shopifyShopDomainSchema = z
  .string()
  .trim()
  .min(1, "Shopify store domain is required.")
  .max(255)
  .transform((raw) =>
    raw
      .replace(/^https?:\/\//i, "")
      .replace(/\/.*$/, "")
      .toLowerCase(),
  )
  .refine(
    (domain) => /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(domain),
    { message: "Shop must be a valid *.myshopify.com domain." },
  );

export const shopifyInstallResponseSchema = z.object({
  installUrl: z.string().url(),
  shop: shopifyShopDomainSchema,
});
export type ShopifyInstallResponse = z.infer<typeof shopifyInstallResponseSchema>;

export const woocommerceInstallResponseSchema = z.object({
  installUrl: z.string().url(),
  storeUrl: httpsUrlSchema,
});
export type WooCommerceInstallResponse = z.infer<typeof woocommerceInstallResponseSchema>;

export const woocommerceCredentialsSchema = z.object({
  consumerKey: z.string().trim().min(6, "Consumer key is required.").max(300),
  consumerSecret: z.string().trim().min(6, "Consumer secret is required.").max(300),
});
export type WooCommerceCredentials = z.infer<typeof woocommerceCredentialsSchema>;

export const mockCredentialsSchema = z.object({
  fixture: z.enum(["pakistani_apparel"]).default("pakistani_apparel"),
});
export type MockCredentials = z.infer<typeof mockCredentialsSchema>;

export const connectStoreInputSchema = z.discriminatedUnion("provider", [
  z.object({
    workspaceId: z.uuid(),
    provider: z.literal("shopify"),
    name: z.string().trim().min(1).max(120).optional(),
    storeUrl: httpsUrlSchema,
    credentials: shopifyCredentialsSchema,
  }),
  z.object({
    workspaceId: z.uuid(),
    provider: z.literal("woocommerce"),
    name: z.string().trim().min(1).max(120).optional(),
    storeUrl: httpsUrlSchema,
    credentials: woocommerceCredentialsSchema,
  }),
  z.object({
    workspaceId: z.uuid(),
    provider: z.literal("mock"),
    name: z.string().trim().min(1).max(120).optional(),
    storeUrl: httpsUrlSchema.default("https://demo.pakcommerce.local"),
    credentials: mockCredentialsSchema.default({ fixture: "pakistani_apparel" }),
  }),
]);
export type ConnectStoreInput = z.infer<typeof connectStoreInputSchema>;

/** Safe read DTO — NEVER contains raw access tokens or secrets. */
export const storeSummarySchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  provider: storeProviderSchema,
  name: z.string(),
  storeUrl: z.string(),
  status: storeStatusSchema,
  credentialHint: z.string().nullable(),
  productCount: z.number().int().min(0),
  variantCount: z.number().int().min(0).default(0),
  orderCount: z.number().int().min(0),
  lastSyncedAt: z.string().nullable(),
  lastSyncError: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type StoreSummary = z.infer<typeof storeSummarySchema>;

export const syncLogSchema = z.object({
  id: z.uuid(),
  storeId: z.uuid(),
  workspaceId: z.uuid(),
  provider: storeProviderSchema,
  status: syncRunStatusSchema,
  fetchedCount: z.number().int().min(0),
  createdCount: z.number().int().min(0),
  updatedCount: z.number().int().min(0),
  skippedCount: z.number().int().min(0),
  errorSummary: z.string().nullable(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
});
export type SyncLog = z.infer<typeof syncLogSchema>;

export const storeImportSummarySchema = z.object({
  store: storeSummarySchema,
  log: syncLogSchema,
});
export type StoreImportSummary = z.infer<typeof storeImportSummarySchema>;

export const createSyncGroupInputSchema = z.object({
  workspaceId: z.uuid(),
  name: z.string().trim().min(1, "Group name is required.").max(120),
  storeIds: z.array(z.uuid()).min(1, "Select at least one store."),
  variantIds: z.array(z.uuid()).min(1, "Select at least one product option."),
  pushOnOrderConfirm: z.boolean().default(true),
});
export type CreateSyncGroupInput = z.infer<typeof createSyncGroupInputSchema>;

export const syncGroupSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  name: z.string(),
  isActive: z.boolean(),
  pushOnOrderConfirm: z.boolean(),
  storeIds: z.array(z.uuid()),
  variantIds: z.array(z.uuid()),
  lastSyncedAt: z.string().nullable(),
  lastSyncSummary: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SyncGroup = z.infer<typeof syncGroupSchema>;

export const syncGroupPushResultSchema = z.object({
  groupId: z.uuid(),
  updated: z.number().int().min(0),
  skipped: z.number().int().min(0),
  failed: z.number().int().min(0),
  summary: z.string(),
  errors: z.array(z.string()),
});
export type SyncGroupPushResult = z.infer<typeof syncGroupPushResultSchema>;

/**
 * One product option whose stock differs between PakCommerce and a store
 * because both changed. Automatic stock updates to that store pause for this
 * option until the seller picks a number (`keep_central` or `keep_store`).
 */
export const stockConflictSchema = z.object({
  /** The store link to resolve: `POST /stores/conflicts/:linkId/resolve`. */
  linkId: z.uuid(),
  storeId: z.uuid(),
  storeName: z.string(),
  provider: storeProviderSchema,
  productId: z.uuid(),
  productTitle: z.string(),
  variantId: z.uuid(),
  /** Null for a product with a single default option. */
  variantTitle: z.string().nullable(),
  sku: z.string().nullable(),
  /** PakCommerce's count. Null when the option does not track stock. */
  pakcommerceQuantity: z.number().int().nullable(),
  /** The count the store reported. */
  storeQuantity: z.number().int(),
  detectedAt: z.string().nullable(),
});
export type StockConflict = z.infer<typeof stockConflictSchema>;

/** A store product waiting for the seller to Allow (or Ignore) into PakCommerce. */
export const storeInboundOfferStatusSchema = z.enum(["pending", "accepted", "dismissed"]);
export type StoreInboundOfferStatus = z.infer<typeof storeInboundOfferStatusSchema>;

export const storeInboundOfferSchema = z.object({
  id: z.uuid(),
  storeId: z.uuid(),
  storeName: z.string(),
  workspaceId: z.uuid(),
  provider: storeProviderSchema,
  externalProductId: z.string(),
  title: z.string(),
  imageUrl: z.string().nullable(),
  status: storeInboundOfferStatusSchema,
  offeredAt: z.string(),
  decidedAt: z.string().nullable(),
});
export type StoreInboundOffer = z.infer<typeof storeInboundOfferSchema>;
