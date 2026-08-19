import {
  createProductInputSchema,
  productSearchQuerySchema,
  updateProductInputSchema,
} from "@pakcommerce/shared";
import { Router } from "express";
import type { ZodType } from "zod";

import { BadRequestError } from "../lib/http-errors.js";
import { requireAuth } from "../middleware/authenticate.js";
import {
  archiveProduct,
  createProduct,
  getProduct,
  listProducts,
  updateProduct,
} from "./product-service.js";

/**
 * HTTP for products.
 *
 * This layer does three things and nothing else: parse the request against the
 * shared contract, call the service, shape the response. No business rules, no
 * database, no seller filtering - that all lives below.
 *
 * Every route is mounted behind `authenticate`, so `requireAuth` cannot fail in
 * practice; it exists to narrow the type and to fail loudly rather than silently
 * if someone mounts this router without the middleware.
 */
export const productRouter = Router();

/** Parses against a contract schema, turning a Zod failure into a 400. */
function parseOrThrow<T>(schema: ZodType<T>, value: unknown, what: string): T {
  const result = schema.safeParse(value);

  if (!result.success) {
    throw new BadRequestError(`Invalid ${what}.`, {
      // Field-level detail, so the dashboard can put the message on the input
      // that caused it rather than showing one generic banner.
      issues: result.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    });
  }

  return result.data;
}

/**
 * Query strings are all strings, and repeated/comma-separated values are
 * ambiguous, so they are normalised before the contract sees them. The contract
 * describes the domain shape; this maps HTTP's flat string world onto it.
 */
function normaliseSearchQuery(query: Record<string, unknown>): Record<string, unknown> {
  const list = (value: unknown): string[] | undefined => {
    if (value === undefined) return undefined;
    if (Array.isArray(value)) return value.map(String);
    return String(value)
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
  };

  return {
    workspaceId: query.workspaceId,
    query: query.query,
    statuses: list(query.statuses),
    inventoryStates: list(query.inventoryStates),
    categoryIds: list(query.categoryIds),
    tags: list(query.tags),
    searchFields: list(query.searchFields),
    ...(query.sort === undefined ? {} : { sort: query.sort }),
    ...(query.limit === undefined ? {} : { limit: Number(query.limit) }),
    cursor: query.cursor,
  };
}

productRouter.post("/", async (request, response, next) => {
  try {
    const auth = requireAuth(request);
    const input = parseOrThrow(createProductInputSchema, request.body, "product");

    response.status(201).json({ data: await createProduct(auth, input) });
  } catch (error) {
    next(error);
  }
});

productRouter.get("/", async (request, response, next) => {
  try {
    const auth = requireAuth(request);
    const query = parseOrThrow(
      productSearchQuerySchema,
      normaliseSearchQuery(request.query as Record<string, unknown>),
      "search query",
    );

    const { items, nextCursor } = await listProducts(auth, query);

    response.json({ data: items, nextCursor });
  } catch (error) {
    next(error);
  }
});

productRouter.get("/:id", async (request, response, next) => {
  try {
    const auth = requireAuth(request);

    response.json({ data: await getProduct(auth, request.params.id) });
  } catch (error) {
    next(error);
  }
});

productRouter.patch("/:id", async (request, response, next) => {
  try {
    const auth = requireAuth(request);
    const input = parseOrThrow(updateProductInputSchema, request.body, "product update");

    response.json({ data: await updateProduct(auth, request.params.id, input) });
  } catch (error) {
    next(error);
  }
});

/** Archives the product. See `archiveProduct` for why this is not a delete. */
productRouter.delete("/:id", async (request, response, next) => {
  try {
    const auth = requireAuth(request);

    response.json({ data: await archiveProduct(auth, request.params.id) });
  } catch (error) {
    next(error);
  }
});
