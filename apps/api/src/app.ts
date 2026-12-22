import cors from "cors";
import express from "express";

import { requireAuth } from "./middleware/auth.js";
import { supabaseTokenVerifier } from "./middleware/verify-supabase-token.js";
import { errorHandler } from "./middleware/error-handler.js";
import { approvalRouter } from "./approvals/approval-router.js";
import { categoryRouter } from "./categories/category-router.js";
import { customerRouter } from "./customers/customer-router.js";
import { conversationRouter } from "./conversations/conversation-router.js";
import { inventoryRouter } from "./inventory/inventory-router.js";
import { orderRouter } from "./orders/order-router.js";
import { productImageUploadHandler } from "./products/image-upload.js";
import { productRouter } from "./products/product-router.js";
import { salesAgentRouter } from "./sales-agent/settings-router.js";
import { createShopifyWebhookRouter } from "./stores/shopify-webhook-router.js";
import { createWooCommerceWebhookRouter } from "./stores/woocommerce-webhook-router.js";
import {
  shopifyOAuthCallbackRouter,
  storeRouter,
  woocommerceOAuthCallbackRouter,
} from "./stores/store-router.js";
import { workspaceRouter } from "./workspaces/workspace-router.js";
import { copilotRouter } from "./copilot/copilot-router.js";
import { createTwilioWebhookRouter } from "./whatsapp/twilio-router.js";
import { createWahaWebhookRouter } from "./whatsapp/waha-router.js";
import { createWhatsAppWebhookRouter } from "./whatsapp/webhook-router.js";
import { createAgentRouter } from "./agent/agent-router.js";
import { healthRouter } from "./routes/health.js";

export interface CreateAppOptions {
  /** CORS origin. Defaults to APP_URL, then http://localhost:3000. */
  appUrl?: string;
}

/**
 * Builds the Express app without binding a port.
 *
 * Kept separate from `index.ts` so tests can drive the app in-process — importing
 * a module that calls `listen()` at import time would leave a socket open.
 */
export function createApp(options: CreateAppOptions = {}): express.Express {
  const appUrl = options.appUrl ?? process.env.APP_URL ?? "http://localhost:3000";

  // Accept a comma-separated list so production and Vercel preview domains can
  // share one deployment without widening CORS to every origin.
  const allowedOrigins = appUrl
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  const app = express();

  app.use(cors({ origin: allowedOrigins }));
  // Meta signs the exact bytes, so the webhook sits before express.json() and
  // reads its own raw body. Public: authenticated by signature, not a token.
  app.use("/api/v1/webhooks/whatsapp", createWhatsAppWebhookRouter());
  app.use("/api/v1/webhooks/twilio", createTwilioWebhookRouter());
  app.use("/api/v1/webhooks/waha", createWahaWebhookRouter());
  app.use("/api/v1/webhooks/shopify", createShopifyWebhookRouter());
  app.use("/api/v1/webhooks/woocommerce", createWooCommerceWebhookRouter());

  // Public OAuth callbacks (verified by HMAC / single-use DB state nonce).
  // `/api/v1/stores/{shopify,woocommerce}/install` fall through to the protected `storeRouter` below.
  app.use("/api/v1/stores/shopify", shopifyOAuthCallbackRouter);
  app.use("/api/v1/stores/woocommerce", woocommerceOAuthCallbackRouter);

  // Before express.json(): the agent router checks its token first, then parses its
  // own body, so a disabled or unauthenticated surface never reveals a parse error.
  app.use("/api/v1/agent", createAgentRouter());

  // Raw binary product-image upload (10 MB cap) mounted before express.json().
  app.post(
    "/api/v1/products/images/upload",
    requireAuth(supabaseTokenVerifier),
    express.raw({
      type: ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"],
      limit: "10mb",
    }),
    productImageUploadHandler,
  );

  app.use(express.json());

  app.use("/health", healthRouter);
  app.use("/api/v1", healthRouter);

  // Everything mounted below requires a valid Supabase access token.
  // Keep public routes above this line; add protected routers below it.
  // Copilot is protected too: its tools will mutate inventory and read seller
  // data, so the endpoint must not be callable by anyone off the street.
  app.use("/api/v1/copilot", requireAuth(supabaseTokenVerifier), copilotRouter);
  app.use("/copilot", requireAuth(supabaseTokenVerifier), copilotRouter);
  app.use("/api/v1/categories", requireAuth(supabaseTokenVerifier), categoryRouter);
  app.use("/api/v1/workspaces/:workspaceId/categories", requireAuth(supabaseTokenVerifier), categoryRouter);
  app.use("/api/v1/products", requireAuth(supabaseTokenVerifier), productRouter);
  app.use("/api/v1/inventory", requireAuth(supabaseTokenVerifier), inventoryRouter);
  app.use("/api/v1/customers", requireAuth(supabaseTokenVerifier), customerRouter);
  app.use("/api/v1/conversations", requireAuth(supabaseTokenVerifier), conversationRouter);
  app.use("/api/v1/sales-agent", requireAuth(supabaseTokenVerifier), salesAgentRouter);
  app.use("/api/v1/stores", requireAuth(supabaseTokenVerifier), storeRouter);
  app.use("/api/v1/orders", requireAuth(supabaseTokenVerifier), orderRouter);
  app.use("/api/v1/approvals", requireAuth(supabaseTokenVerifier), approvalRouter);
  app.use("/api/v1/workspaces", requireAuth(supabaseTokenVerifier), workspaceRouter);

  app.use(
    "/api/v1",
    requireAuth(supabaseTokenVerifier),
    (_req, res) => {
      res.status(404).json({
        error: { code: "not_found", message: "Unknown API endpoint." },
      });
    },
  );

  // Last, and after every route: Express picks error handlers by arity and only
  // consults the ones registered after the route that threw.
  app.use(errorHandler);

  return app;
}
