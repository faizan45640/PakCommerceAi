import type { AppSupabaseClient } from "@pakcommerce/integrations/supabase";
import { Router, raw } from "express";

import { getWhatsAppProviderName } from "./config.js";
import { processInbound } from "./inbound-processing.js";
import type { WhatsAppProvider } from "./provider.js";
import { getWahaConfig, WahaProvider } from "./waha.js";

/**
 * WAHA WhatsApp webhook (inbound messages and acks).
 *
 * Mounted BEFORE `express.json()` so HMAC verification runs over exact raw bytes.
 */

export interface WahaWebhookDeps {
  getProvider?: () => WhatsAppProvider | null;
  getDb?: () => AppSupabaseClient;
}

export function createWahaWebhookRouter(deps: WahaWebhookDeps = {}): Router {
  const router = Router();

  router.post("/", raw({ type: "application/json", limit: "2mb" }), async (req, res) => {
    const config = getWhatsAppProviderName() === "waha" ? getWahaConfig() : null;
    if (!config) return void res.status(404).end();
    const provider = deps.getProvider?.() ?? new WahaProvider(config);

    const rawBody = Buffer.isBuffer(req.body) ? req.body : null;
    if (!rawBody || !provider.verifyRequest(rawBody, req.headers)) {
      return void res.status(401).end();
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString("utf8"));
    } catch {
      return void res.status(400).end();
    }

    try {
      const parsed = await provider.parseInbound(payload);
      await processInbound(parsed, config.workspaceId, deps.getDb?.());
      res.status(200).json({ ok: true });
    } catch {
      res.status(500).end();
    }
  });

  return router;
}
