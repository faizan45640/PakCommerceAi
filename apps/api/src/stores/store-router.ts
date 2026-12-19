import { connectStoreInputSchema } from "@pakcommerce/shared";
import { Router } from "express";
import { z } from "zod";

import { parseOrThrow } from "../lib/parse-or-throw.js";
import { sellerContext } from "../middleware/seller-context.js";
import {
  connectStore,
  disconnectStore,
  listStores,
  listSyncLogs,
  syncStoreProducts,
  testStoreConnection,
} from "./store-service.js";

const workspaceQuerySchema = z.object({ workspaceId: z.uuid() });
const idSchema = z.uuid();

export const storeRouter = Router();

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
