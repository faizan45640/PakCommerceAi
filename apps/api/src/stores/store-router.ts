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
  createSyncGroup,
  deleteSyncGroup,
  listProductStoreLinks,
  listSyncGroups,
  pushSingleProductInventory,
  pushSyncGroupInventory,
} from "./sync-group-service.js";
import {
  connectStore,
  disconnectStore,
  listStores,
  listSyncLogs,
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
    response.redirect(302, `${webUrl}/dashboard/settings?${params.toString()}`);
  } catch (error) {
    const reason =
      error instanceof Error ? error.message : "Could not complete Shopify connection.";
    const params = new URLSearchParams({
      shopify: "error",
      reason: reason.slice(0, 200),
    });
    response.redirect(302, `${webUrl}/dashboard/settings?${params.toString()}`);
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
