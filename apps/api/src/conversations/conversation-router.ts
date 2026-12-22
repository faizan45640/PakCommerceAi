import {
  conversationSearchQuerySchema,
  messageListQuerySchema,
  orderApprovalInputSchema,
} from "@pakcommerce/shared/conversations";
import { Router } from "express";
import { z } from "zod";

import { NotFoundError } from "../lib/http-errors.js";
import { parseOrThrow } from "../lib/parse-or-throw.js";
import { sellerContext } from "../middleware/seller-context.js";
import {
  getConversation,
  listConversations,
  listMessages,
  markConversationRead,
  sendSellerReply,
  sendSellerReplyInputSchema,
  transitionConversationState,
  transitionConversationInputSchema,
} from "./conversation-service.js";
import { getAiActivity } from "./ai-activity.js";
import { decideOrderApproval } from "./order-approval.js";
import { resetConversationCustomer } from "./reset-customer.js";
import { downloadAudioMedia } from "../sales-agent/voice-transcription.js";
import { createApiSupabaseAdminClient } from "../lib/supabase.js";
import { getActiveWhatsApp } from "../whatsapp/factory.js";
import { isMockInboundEnabled, ingestMockInbound, mockInboundBodySchema } from "./mock-inbound.js";

/**
 * HTTP for the WhatsApp inbox: list, thread, messages, mark read, and the mock
 * inbound endpoint. Conversations are created by inbound ingestion only.
 */
export const conversationRouter = Router();

/** Seller reply over WhatsApp. Only while the seller holds the conversation (`human_takeover`). */
conversationRouter.post("/:id/messages", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const id = parseOrThrow(idSchema, request.params.id, "conversation id");
    const input = parseOrThrow(sendSellerReplyInputSchema, request.body, "reply");

    const active = getActiveWhatsApp();
    // Spike-only: the one connected number belongs to one workspace. Any other
    // workspace (even the caller's own) must not send through it.
    if (!active || (active.workspaceId !== null && input.workspaceId !== active.workspaceId)) {
      throw new NotFoundError("WhatsApp is not connected.");
    }

    response.status(201).json({ data: await sendSellerReply(auth, id, input, active.provider) });
  } catch (error) {
    next(error);
  }
});

const idSchema = z.uuid();
const workspaceQuerySchema = z.object({ workspaceId: z.uuid() });

function normaliseConversationQuery(query: Record<string, unknown>): Record<string, unknown> {
  const states =
    query.states === undefined
      ? undefined
      : (Array.isArray(query.states) ? query.states.map(String) : String(query.states).split(","))
          .map((entry) => entry.trim())
          .filter(Boolean);

  return {
    workspaceId: query.workspaceId,
    query: query.query,
    states,
    // Query strings are text: only "true" turns the filter on.
    ...(query.unreadOnly === undefined ? {} : { unreadOnly: query.unreadOnly === "true" }),
    ...(query.limit === undefined ? {} : { limit: Number(query.limit) }),
    cursor: query.cursor,
  };
}

conversationRouter.get("/", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const query = parseOrThrow(
      conversationSearchQuerySchema,
      normaliseConversationQuery(request.query as Record<string, unknown>),
      "conversation query",
    );

    const { items, meta, nextCursor } = await listConversations(auth, query);

    response.json({ data: items, meta, nextCursor });
  } catch (error) {
    next(error);
  }
});

/** Registered before `/:id` routes; POST-only so it never shadows a read. */
conversationRouter.post("/mock-inbound", async (request, response, next) => {
  try {
    if (!isMockInboundEnabled()) throw new NotFoundError("Unknown API endpoint.");

    const auth = sellerContext(request);
    const body = parseOrThrow(mockInboundBodySchema, request.body, "mock inbound message");

    const result = await ingestMockInbound(auth, body);

    response.status(result.duplicate ? 200 : 201).json({ data: result });
  } catch (error) {
    next(error);
  }
});

conversationRouter.get("/:id", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const id = parseOrThrow(idSchema, request.params.id, "conversation id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "conversation query");

    response.json({ data: await getConversation(auth, workspaceId, id) });
  } catch (error) {
    next(error);
  }
});

/**
 * Authenticated media proxy so the HTTPS web dashboard can play HTTP-only or
 * auth-protected WhatsApp voice notes (WAHA `X-Api-Key`, Meta `Bearer`, Twilio
 * `Basic`) without exposing provider credentials or hitting mixed-content blocks.
 */
conversationRouter.get("/:id/messages/:messageId/media/:index", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const id = parseOrThrow(idSchema, request.params.id, "conversation id");
    const messageId = parseOrThrow(idSchema, request.params.messageId, "message id");
    const index = Number(request.params.index);
    if (!Number.isInteger(index) || index < 0 || index > 20) {
      throw new NotFoundError("Media attachment not found.");
    }
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "conversation query");

    await getConversation(auth, workspaceId, id);

    const admin = createApiSupabaseAdminClient();
    const { data: msg, error } = await admin
      .from("messages")
      .select("media")
      .eq("id", messageId)
      .eq("conversation_id", id)
      .eq("workspace_id", workspaceId)
      .maybeSingle();
    if (error || !msg || !Array.isArray(msg.media)) {
      throw new NotFoundError("Media attachment not found.");
    }
    const entry = msg.media[index] as { url?: unknown; contentType?: unknown } | undefined;
    const rawUrl = typeof entry?.url === "string" ? entry.url : "";
    if (!rawUrl) {
      throw new NotFoundError("Media attachment not found.");
    }

    const downloaded = await downloadAudioMedia(rawUrl);
    if (!downloaded) {
      response.status(502).json({ error: { code: "media_unavailable", message: "Could not load voice note." } });
      return;
    }

    const contentType =
      typeof entry?.contentType === "string" && entry.contentType.trim()
        ? entry.contentType.split(";")[0]!.trim()
        : downloaded.mimeType;

    response.setHeader("Content-Type", contentType || "audio/ogg");
    response.setHeader("Cache-Control", "private, max-age=3600");
    response.setHeader("Accept-Ranges", "bytes");
    response.send(Buffer.from(downloaded.bytes));
  } catch (error) {
    next(error);
  }
});

conversationRouter.get("/:id/messages", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const id = parseOrThrow(idSchema, request.params.id, "conversation id");
    const query = parseOrThrow(
      messageListQuerySchema,
      {
        workspaceId: request.query.workspaceId,
        ...(request.query.limit === undefined ? {} : { limit: Number(request.query.limit) }),
        cursor: request.query.cursor,
      },
      "message query",
    );

    const { items, meta, nextCursor } = await listMessages(auth, id, query);

    response.json({ data: items, meta, nextCursor });
  } catch (error) {
    next(error);
  }
});

conversationRouter.get("/:id/ai-activity", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const id = parseOrThrow(idSchema, request.params.id, "conversation id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "conversation query");

    response.json({ data: await getAiActivity(auth, workspaceId, id) });
  } catch (error) {
    next(error);
  }
});

conversationRouter.post("/:id/read", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const id = parseOrThrow(idSchema, request.params.id, "conversation id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "conversation query");

    response.json({ data: await markConversationRead(auth, workspaceId, id) });
  } catch (error) {
    next(error);
  }
});

/**
 * Wipes a conversation's messages and LangGraph checkpoint memory and returns
 * the thread to `ai_active`, leaving confirmed orders untouched. Authenticated
 * sellers may reset their own threads (ownership is proven via RLS first).
 * Unlike mock-inbound, this is not gated by `ENABLE_MOCK_INBOUND`.
 */
conversationRouter.post("/:id/reset", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const id = parseOrThrow(idSchema, request.params.id, "conversation id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "conversation query");

    // Prove ownership via RLS before touching admin client.
    await getConversation(auth, workspaceId, id);

    const admin = createApiSupabaseAdminClient();
    const { error: msgErr } = await admin.from("messages").delete().eq("conversation_id", id);
    if (msgErr) throw new Error(msgErr.message, { cause: msgErr });

    const { error: convErr } = await admin
      .from("conversations")
      .update({
        state: "ai_active",
        handoff_reason: null,
        unread_count: 0,
        last_message_preview: null,
        last_message_sender: null,
        last_message_at: null,
      })
      .eq("id", id)
      .eq("workspace_id", workspaceId);
    if (convErr) throw new Error(convErr.message, { cause: convErr });

    const mlUrl = process.env.ML_URL?.trim();
    const token = process.env.AGENT_SERVICE_TOKEN?.trim();
    if (mlUrl && token) {
      await fetch(`${mlUrl.replace(/\/+$/, "")}/agent/reset`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ conversationId: id }),
        signal: AbortSignal.timeout(10_000),
      }).catch(() => undefined);
    }

    response.json({ data: await getConversation(auth, workspaceId, id) });
  } catch (error) {
    next(error);
  }
});

/**
 * Full customer reset for clean end-to-end testing: restocks inventory for
 * locally-deducted orders, deletes all orders/chats/messages/notes/memory for
 * that customer, and deletes the customer record itself.
 */
conversationRouter.post("/:id/reset-customer", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const id = parseOrThrow(idSchema, request.params.id, "conversation id");
    const { workspaceId } = parseOrThrow(workspaceQuerySchema, request.query, "conversation query");

    response.json({ data: await resetConversationCustomer(auth, workspaceId, id) });
  } catch (error) {
    next(error);
  }
});

/** Seller-driven state change: take over, hand back to the AI, turn AI off, close. */
conversationRouter.post("/:id/state", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const id = parseOrThrow(idSchema, request.params.id, "conversation id");
    const input = parseOrThrow(transitionConversationInputSchema, request.body, "conversation state");

    response.json({ data: await transitionConversationState(auth, id, input) });
  } catch (error) {
    next(error);
  }
});

/**
 * Seller decision on an AI order waiting for approval. Approve confirms the
 * order, hands the thread back to the AI and tells the buyer; reject cancels
 * the draft and leaves the thread with the seller.
 */
conversationRouter.post("/:id/order-approval", async (request, response, next) => {
  try {
    const auth = sellerContext(request);
    const id = parseOrThrow(idSchema, request.params.id, "conversation id");
    const input = parseOrThrow(orderApprovalInputSchema, request.body, "order approval");

    const active = getActiveWhatsApp();
    // Same spike rule as replies: the connected number belongs to one workspace.
    const usable = active && (active.workspaceId === null || active.workspaceId === input.workspaceId);

    response.json({
      data: await decideOrderApproval(auth, id, input, usable ? active.provider : null),
    });
  } catch (error) {
    next(error);
  }
});
