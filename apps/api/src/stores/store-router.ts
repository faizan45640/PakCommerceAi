import {
  connectStoreInputSchema,
  createSyncGroupInputSchema,
  shopifyShopDomainSchema,
} from "@pakcommerce/shared";
import express, { Router } from "express";
import { z } from "zod";

import { parseOrThrow } from "../lib/parse-or-throw.js";
import { sellerContext } from "../middleware/seller-context.js";
import {
  completeShopifyOAuthCallback,
  resolveWebAppUrl,
  startShopifyOAuth,
} from "./shopify-oauth-service.js";
import {
  completeWooCommerceOAuthCallback,
  startWooCommerceOAuth,
} from "./woocommerce-oauth-service.js";
import { enqueueStoreSync } from "../queue/store-sync-queue.js";
import {
  applyCategorySyncRuleNow,
  createPartnerShare,
  deleteCategorySyncRule,
  getProductChannelStatuses,
  listCategorySyncRules,
  listPartnerShares,
  listStockConflicts,
  publishProductToStore,
  resolveStockConflict,
  revokePartnerShare,
  setProductStoreSyncEnabled,
  upsertCategorySyncRule,
} from "./channel-control-service.js";
import {
  getPartnerCatalog,
  importPartnerProduct,
  listPartnerAccessLog,
} from "./partner-service.js";
import {
  createSyncGroup,
  deleteSyncGroup,
  listProductStoreLinks,
  listSyncGroups,
  pushSingleProductInventory,
  pushSyncGroupInventory,
} from "./sync-group-service.js";
import {
  acceptInboundOffer,
  dismissInboundOffer,
  listInboundOffers,
} from "./inbound-offers.js";
import {
  connectStore,
  disconnectStore,
  listStores,
  listSyncLogs,
  repairStoreWebhooks,
  syncStoreProducts,
  testStoreConnection,
} from "./store-service.js";

const workspaceQuerySchema = z.object({ workspaceId: z.uuid() });
const shopifyInstallQuerySchema = z.object({
  workspaceId: z.uuid(),
  shop: shopifyShopDomainSchema,
  mode: z.enum(["json", "redirect"]).optional(),
});
const woocommerceInstallQuerySchema = z.object({
  workspaceId: z.uuid(),
  storeUrl: z.string().trim().min(1).max(300),
  mode: z.enum(["json", "redirect"]).optional(),
});
const idSchema = z.uuid();

/**
 * Public OAuth callback router — mounted BEFORE `requireAuth` in `app.ts`
 * because Shopify redirects the browser without a Supabase bearer token.
 * Protected by strict *.myshopify.com validation, HMAC verification, and
 * single-use DB state nonce bound to the logged-in workspace.
 */
export const shopifyOAuthCallbackRouter = Router();

shopifyOAuthCallbackRouter.get("/callback", async (request, response) => {
  const webUrl = resolveWebAppUrl();
  try {
    const result = await completeShopifyOAuthCallback(request.query, request);
    const params = new URLSearchParams({
      shopify: "connected",
      storeId: result.storeId,
      shop: result.shop,
    });
    response.redirect(302, `${webUrl}/dashboard/store-sync?${params.toString()}`);
  } catch (error) {
    const reason =
      error instanceof Error ? error.message : "Could not complete Shopify connection.";
    const params = new URLSearchParams({
      shopify: "error",
      reason: reason.slice(0, 200),
    });
    response.redirect(302, `${webUrl}/dashboard/store-sync?${params.toString()}`);
  }
});

/**
 * Public WooCommerce Application Auth callback — WooCommerce POSTs generated
 * consumer_key/consumer_secret directly to this URL with `user_id` (our single-use nonce).
 */
export const woocommerceOAuthCallbackRouter = Router();

woocommerceOAuthCallbackRouter.post("/callback", express.json(), async (request, response, next) => {
  try {
    const body =
      request.body && typeof request.body === "object"
        ? (request.body as Record<string, unknown>)
        : {};
    const result = await completeWooCommerceOAuthCallback(body, request);
    response.status(200).json({ ok: true, data: result });
  } catch (error) {
    next(error);
  }
});

export const storeRouter = Router();

storeRouter.get("/woocommerce/install", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const { workspaceId, storeUrl, mode } = parseOrThrow(
      woocommerceInstallQuerySchema,
      request.query,
      "woocommerce install query",
    );
    const result = await startWooCommerceOAuth(auth, workspaceId, storeUrl, request);
    if (mode === "json" || request.get("Accept")?.includes("application/json")) {
      response.json({ data: result });
      return;
    }
    response.redirect(302, result.installUrl);
  } catch (error) {
    next(error);
  }
});

storeRouter.get("/shopify/install", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const { workspaceId, shop, mode } = parseOrThrow(
      shopifyInstallQuerySchema,
      request.query,
      "shopify install query",
    );
    const result = await startShopifyOAuth(auth, workspaceId, shop, request);
    if (mode === "json" || request.get("Accept")?.includes("application/json")) {
      response.json({ data: result });
      return;
    }
    response.redirect(302, result.installUrl);
  } catch (error) {
    next(error);
  }
});

storeRouter.get("/", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "store query");
    response.json({ data: await listStores(auth, workspaceId) });
  } catch (error) {
    next(error);
  }
});

storeRouter.get("/sync-logs", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "sync logs query");
    const storeId =
      typeof request.query.storeId === "string" && request.query.storeId.trim()
        ? parseOrThrow(idSchema, request.query.storeId, "store id")
        : undefined;
    const limit =
      request.query.limit !== undefined ? Number(request.query.limit) : 30;
    response.json({ data: await listSyncLogs(auth, workspaceId, storeId, limit) });
  } catch (error) {
    next(error);
  }
});

storeRouter.get("/inbound-offers", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "inbound offers query");
    response.json({ data: await listInboundOffers(auth, workspaceId) });
  } catch (error) {
    next(error);
  }
});

storeRouter.post("/inbound-offers/:id/accept", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const offerId = parseOrThrow(idSchema, request.params.id, "offer id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "accept offer query");
    response.json({ data: await acceptInboundOffer(auth, workspaceId, offerId) });
  } catch (error) {
    next(error);
  }
});

storeRouter.post("/inbound-offers/:id/dismiss", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const offerId = parseOrThrow(idSchema, request.params.id, "offer id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "dismiss offer query");
    response.json({ data: await dismissInboundOffer(auth, workspaceId, offerId) });
  } catch (error) {
    next(error);
  }
});

storeRouter.get("/products/:productId/channels", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const productId = parseOrThrow(idSchema, request.params.productId, "product id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "channels query");
    response.json({ data: await getProductChannelStatuses(auth, workspaceId, productId) });
  } catch (error) {
    next(error);
  }
});

storeRouter.patch("/products/:productId/channels/:storeId", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const productId = parseOrThrow(idSchema, request.params.productId, "product id");
    const storeId = parseOrThrow(idSchema, request.params.storeId, "store id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "channel toggle query");
    const body = parseOrThrow(z.object({ syncEnabled: z.boolean() }), request.body, "channel toggle body");
    await setProductStoreSyncEnabled(auth, workspaceId, productId, storeId, body.syncEnabled);
    response.json({ data: { ok: true, syncEnabled: body.syncEnabled } });
  } catch (error) {
    next(error);
  }
});

storeRouter.post("/products/:productId/publish", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const productId = parseOrThrow(idSchema, request.params.productId, "product id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "publish query");
    const body = parseOrThrow(z.object({ storeId: z.uuid() }), request.body, "publish body");
    response.status(201).json({
      data: await publishProductToStore(auth, workspaceId, productId, body.storeId),
    });
  } catch (error) {
    next(error);
  }
});

storeRouter.get("/conflicts", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const { workspaceId, productId } = parseOrThrow(
      z.object({ workspaceId: z.uuid(), productId: z.uuid().optional() }),
      request.query,
      "conflicts query",
    );
    response.json({ data: await listStockConflicts(auth, workspaceId, productId) });
  } catch (error) {
    next(error);
  }
});

storeRouter.post("/conflicts/:linkId/resolve", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const linkId = parseOrThrow(idSchema, request.params.linkId, "conflict link id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "conflict query");
    const body = parseOrThrow(
      z.object({ resolution: z.enum(["keep_central", "keep_store"]) }),
      request.body,
      "conflict resolution",
    );
    response.json({
      data: await resolveStockConflict(auth, workspaceId, linkId, body.resolution),
    });
  } catch (error) {
    next(error);
  }
});

storeRouter.get("/category-rules", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "category rules query");
    response.json({ data: await listCategorySyncRules(auth, workspaceId) });
  } catch (error) {
    next(error);
  }
});

storeRouter.post("/category-rules", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const input = parseOrThrow(
      z.object({
        workspaceId: z.uuid(),
        categoryId: z.uuid(),
        storeId: z.uuid(),
        autoPublish: z.boolean().optional(),
      }),
      request.body,
      "category rule input",
    );
    response.status(201).json({ data: await upsertCategorySyncRule(auth, input) });
  } catch (error) {
    next(error);
  }
});

storeRouter.post("/category-rules/:ruleId/apply", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const ruleId = parseOrThrow(idSchema, request.params.ruleId, "rule id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "category rule query");
    response.json({ data: await applyCategorySyncRuleNow(auth, workspaceId, ruleId) });
  } catch (error) {
    next(error);
  }
});

storeRouter.delete("/category-rules/:ruleId", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const ruleId = parseOrThrow(idSchema, request.params.ruleId, "rule id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "category rule query");
    await deleteCategorySyncRule(auth, workspaceId, ruleId);
    response.status(204).end();
  } catch (error) {
    next(error);
  }
});

storeRouter.get("/partner-shares", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "partner shares query");
    response.json({ data: await listPartnerShares(auth, workspaceId) });
  } catch (error) {
    next(error);
  }
});

storeRouter.post("/partner-shares", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const input = parseOrThrow(
      z.object({
        workspaceId: z.uuid(),
        partnerEmail: z.string().email(),
        permission: z.enum(["view_only", "auto_sync"]).default("view_only"),
        categoryId: z.uuid().nullable().optional(),
        productId: z.uuid().nullable().optional(),
      }),
      request.body,
      "partner share input",
    );
    response.status(201).json({ data: await createPartnerShare(auth, input) });
  } catch (error) {
    next(error);
  }
});

storeRouter.post("/partner-shares/:shareId/revoke", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const shareId = parseOrThrow(idSchema, request.params.shareId, "share id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "partner share query");
    await revokePartnerShare(auth, workspaceId, shareId);
    response.json({ data: { ok: true } });
  } catch (error) {
    next(error);
  }
});

storeRouter.get("/partner-catalog", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "partner catalog query");
    response.json({ data: await getPartnerCatalog(auth, workspaceId) });
  } catch (error) {
    next(error);
  }
});

storeRouter.post("/partner-catalog/import", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const input = parseOrThrow(
      z.object({
        workspaceId: z.uuid(),
        shareId: z.uuid(),
        productId: z.uuid(),
        storeId: z.uuid().optional(),
      }),
      request.body,
      "partner import input",
    );
    response.status(201).json({ data: await importPartnerProduct(auth, input) });
  } catch (error) {
    next(error);
  }
});

storeRouter.get("/partner-access-log", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "partner access log query");
    response.json({ data: await listPartnerAccessLog(auth, workspaceId) });
  } catch (error) {
    next(error);
  }
});

storeRouter.get("/product-links", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "product links query");
    response.json({ data: await listProductStoreLinks(auth, workspaceId) });
  } catch (error) {
    next(error);
  }
});

storeRouter.post("/products/:productId/sync", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const productId = parseOrThrow(idSchema, request.params.productId, "product id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "product sync query");
    const rawStoreIds = request.body?.storeIds;
    const storeIds = Array.isArray(rawStoreIds)
      ? rawStoreIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      : undefined;
    response.json({
      data: await pushSingleProductInventory(auth, workspaceId, productId, storeIds),
    });
  } catch (error) {
    next(error);
  }
});

storeRouter.get("/sync-groups", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "sync groups query");
    response.json({ data: await listSyncGroups(auth, workspaceId) });
  } catch (error) {
    next(error);
  }
});

storeRouter.post("/sync-groups", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const input = parseOrThrow(createSyncGroupInputSchema, request.body, "create sync group");
    response.status(201).json({ data: await createSyncGroup(auth, input) });
  } catch (error) {
    next(error);
  }
});

storeRouter.post("/sync-groups/:groupId/push", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const groupId = parseOrThrow(idSchema, request.params.groupId, "sync group id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "sync group query");
    response.json({ data: await pushSyncGroupInventory(auth, workspaceId, groupId) });
  } catch (error) {
    next(error);
  }
});

storeRouter.delete("/sync-groups/:groupId", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const groupId = parseOrThrow(idSchema, request.params.groupId, "sync group id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "sync group query");
    await deleteSyncGroup(auth, workspaceId, groupId);
    response.status(204).end();
  } catch (error) {
    next(error);
  }
});

storeRouter.post("/", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const input = parseOrThrow(connectStoreInputSchema, request.body, "connect store");
    const store = await connectStore(auth, input);
    response.status(201).json({ data: store });
  } catch (error) {
    next(error);
  }
});

storeRouter.post("/:id/test", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const storeId = parseOrThrow(idSchema, request.params.id, "store id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "store query");
    response.json({ data: await testStoreConnection(auth, workspaceId, storeId) });
  } catch (error) {
    next(error);
  }
});

storeRouter.post("/:id/sync", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const storeId = parseOrThrow(idSchema, request.params.id, "store id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "store query");

    if (request.query.async === "true") {
      const queued = await enqueueStoreSync({
        storeId,
        workspaceId,
        sellerId: auth.sellerId,
        triggeredBy: "manual",
      });
      if (queued.queued) {
        response.status(202).json({ data: { queued: true, jobId: queued.jobId } });
        return;
      }
    }

    response.json({ data: await syncStoreProducts(auth, workspaceId, storeId) });
  } catch (error) {
    next(error);
  }
});

storeRouter.post("/:id/repair-webhooks", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const storeId = parseOrThrow(idSchema, request.params.id, "store id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "store query");
    response.json({ data: await repairStoreWebhooks(auth, workspaceId, storeId, request) });
  } catch (error) {
    next(error);
  }
});

storeRouter.delete("/:id", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const storeId = parseOrThrow(idSchema, request.params.id, "store id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "store query");
    await disconnectStore(auth, workspaceId, storeId);
    response.status(204).end();
  } catch (error) {
    next(error);
  }
});
