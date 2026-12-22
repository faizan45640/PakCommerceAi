import { z } from "zod";

import { moneySchema } from "@pakcommerce/shared/products";

/**
 * Conversation states for the WhatsApp inbox.
 *
 * - `open`: a live conversation nobody is handling yet (AI is off for it).
 * - `ai_active`: the Sales Agent is answering the buyer.
 * - `waiting_approval`: the agent proposed an action (for example a draft
 *   order) that a seller must approve. The agent stays silent until then.
 * - `human_takeover`: a seller is replying. The agent stays silent.
 * - `closed`: resolved. A new buyer message reopens it.
 */
export const conversationStateValues = [
  "open",
  "ai_active",
  "waiting_approval",
  "human_takeover",
  "closed",
] as const;

/** Who caused a state change. `buyer` means a new inbound message. */
export const conversationActorValues = ["buyer", "ai", "seller", "system"] as const;

export const conversationStateSchema = z.enum(conversationStateValues);
export const conversationActorSchema = z.enum(conversationActorValues);

export type ConversationState = z.infer<typeof conversationStateSchema>;
export type ConversationActor = z.infer<typeof conversationActorSchema>;

type TransitionRules = {
  readonly [From in ConversationState]: {
    readonly [To in ConversationState]?: readonly ConversationActor[];
  };
};

/**
 * Closed transition map: `from -> to -> actors allowed to make that move`.
 *
 * The safety rules live here:
 * - The AI can only leave `ai_active`, and only to ask for approval or hand
 *   off. It can never take a conversation back from a seller, approve its own
 *   request, reopen, or close.
 * - A buyer message can only reopen a closed conversation.
 * - Only a seller hands a conversation back to the AI. Approving or rejecting
 *   a draft order is a seller action, so the approval endpoint performs
 *   `waiting_approval -> ai_active` as `seller`.
 * - `system` may switch an open conversation to the AI and auto-close any live
 *   conversation (for example after days of silence). Nothing else.
 */
export const CONVERSATION_STATE_TRANSITIONS = {
  open: {
    ai_active: ["seller", "system"],
    human_takeover: ["seller"],
    closed: ["seller", "system"],
  },
  ai_active: {
    open: ["seller"],
    waiting_approval: ["ai"],
    human_takeover: ["ai", "seller"],
    closed: ["seller", "system"],
  },
  waiting_approval: {
    open: ["seller"],
    ai_active: ["seller"],
    human_takeover: ["seller"],
    closed: ["seller", "system"],
  },
  human_takeover: {
    open: ["seller"],
    ai_active: ["seller"],
    closed: ["seller", "system"],
  },
  closed: {
    open: ["buyer", "seller"],
    ai_active: ["buyer"],
  },
} as const satisfies TransitionRules;

/**
 * Flat `from -> to` edges, ignoring actors. The database only sees edges (it
 * cannot know which actor the API is acting for), so the Postgres trigger
 * enforces exactly this list and a test diffs it against the SQL. Actor rules
 * are enforced in the API with `assertConversationTransition`.
 */
export const CONVERSATION_TRANSITION_EDGES: readonly (readonly [
  ConversationState,
  ConversationState,
])[] = conversationStateValues.flatMap((from) =>
  Object.keys(CONVERSATION_STATE_TRANSITIONS[from]).map(
    (to) => [from, to as ConversationState] as const,
  ),
);

export const conversationContractVersion = "2026-11-15";

export function canTransitionConversation(
  from: ConversationState,
  to: ConversationState,
  actor: ConversationActor,
): boolean {
  if (from === to) {
    return false;
  }

  const rules = CONVERSATION_STATE_TRANSITIONS[from] as TransitionRules[ConversationState];
  const actors = rules[to];
  return actors !== undefined && actors.includes(actor);
}

export function assertConversationTransition(
  from: ConversationState,
  to: ConversationState,
  actor: ConversationActor,
): void {
  if (!canTransitionConversation(from, to, actor)) {
    throw new Error(`Illegal conversation transition by ${actor}: ${from} → ${to}`);
  }
}

/** The agent may send a message only while it holds the conversation. */
export function aiMayReply(state: ConversationState): boolean {
  return state === "ai_active";
}

/**
 * State after a new buyer message. A live conversation keeps its state (the
 * agent still only replies when `aiMayReply` says so); a closed one reopens.
 */
export function stateAfterBuyerMessage(
  state: ConversationState,
  aiEnabled: boolean,
): ConversationState {
  return state === "closed" ? reopenStateFor(aiEnabled) : state;
}

/**
 * State a closed conversation reopens into when the buyer writes again.
 * `aiEnabled` is the seller's per-workspace "let the agent answer" setting.
 */
export function reopenStateFor(aiEnabled: boolean): ConversationState {
  return aiEnabled ? "ai_active" : "open";
}

// ---------------------------------------------------------------------------
// Conversation and message records (T-068). The API maps database rows onto
// these; the dashboard and the Python agent only ever see these shapes.
// ---------------------------------------------------------------------------

export const conversationChannelValues = ["whatsapp"] as const;
export const messageDirectionValues = ["inbound", "outbound"] as const;
/** Who wrote a message. Same names as the actors, so an AI reply is `ai`. */
export const messageSenderValues = ["buyer", "ai", "seller", "system"] as const;
/**
 * `received` for inbound. Outbound starts `queued` and follows the provider's
 * status callbacks.
 */
export const messageStatusValues = [
  "received",
  "queued",
  "sent",
  "delivered",
  "read",
  "failed",
] as const;

export const MAX_MESSAGE_BODY_LENGTH = 4096;
export const MAX_MESSAGE_MEDIA = 10;
export const CONVERSATION_PREVIEW_LENGTH = 160;

export const conversationChannelSchema = z.enum(conversationChannelValues);
export const messageDirectionSchema = z.enum(messageDirectionValues);
export const messageSenderSchema = z.enum(messageSenderValues);
export const messageStatusSchema = z.enum(messageStatusValues);

export type ConversationChannel = z.infer<typeof conversationChannelSchema>;
export type MessageDirection = z.infer<typeof messageDirectionSchema>;
export type MessageSender = z.infer<typeof messageSenderSchema>;
export type MessageStatus = z.infer<typeof messageStatusSchema>;

const conversationIdSchema = z.uuid();
const conversationTimestampSchema = z.iso.datetime({ offset: true });

export const messageMediaSchema = z.object({
  /** Provider URL, http(s) only. Fetching it may need the seller's provider credentials. */
  url: z.url({ protocol: /^https?$/ }),
  contentType: z.string().trim().min(1).max(100),
  /** Optional voice-note transcript generated by Gemini Transcribe. */
  transcript: z.string().max(4000).optional(),
});

export const messageSchema = z.object({
  id: conversationIdSchema,
  conversationId: conversationIdSchema,
  direction: messageDirectionSchema,
  sender: messageSenderSchema,
  body: z.string().max(MAX_MESSAGE_BODY_LENGTH).nullable(),
  media: z.array(messageMediaSchema).max(MAX_MESSAGE_MEDIA),
  status: messageStatusSchema,
  createdAt: conversationTimestampSchema,
});

export const conversationSchema = z.object({
  id: conversationIdSchema,
  workspaceId: conversationIdSchema,
  channel: conversationChannelSchema,
  /** Normalised phone (see `normalizePhone`); the buyer's identity. */
  buyerPhone: z.string().min(1).max(32),
  /** Name the buyer shows on WhatsApp. Not verified. */
  buyerName: z.string().max(200).nullable(),
  /** Linked Customer 360 record when one exists for this phone. */
  customerId: conversationIdSchema.nullable(),
  state: conversationStateSchema,
  handoffReason: z.string().max(500).nullable(),
  unreadCount: z.int().nonnegative(),
  lastMessageAt: conversationTimestampSchema.nullable(),
  lastMessagePreview: z.string().max(CONVERSATION_PREVIEW_LENGTH).nullable(),
  lastMessageSender: messageSenderSchema.nullable(),
  stateChangedAt: conversationTimestampSchema,
  createdAt: conversationTimestampSchema,
  updatedAt: conversationTimestampSchema,
});

export const conversationSearchQuerySchema = z.object({
  workspaceId: conversationIdSchema,
  /** Matches buyer name or phone. */
  query: z.string().trim().min(1).max(120).optional(),
  states: z.array(conversationStateSchema).max(conversationStateValues.length).optional(),
  unreadOnly: z.boolean().default(false),
  limit: z.int().min(1).max(100).default(25),
  cursor: z.string().trim().min(1).max(500).optional(),
});

export const messageListQuerySchema = z.object({
  workspaceId: conversationIdSchema,
  /** Newest first, then the client reverses for display. */
  limit: z.int().min(1).max(200).default(50),
  cursor: z.string().trim().min(1).max(500).optional(),
});

export type MessageMedia = z.infer<typeof messageMediaSchema>;
export type Message = z.infer<typeof messageSchema>;
export type Conversation = z.infer<typeof conversationSchema>;
export type ConversationSearchQuery = z.input<typeof conversationSearchQuerySchema>;
export type ParsedConversationSearchQuery = z.output<typeof conversationSearchQuerySchema>;
export type MessageListQuery = z.input<typeof messageListQuerySchema>;
export type ParsedMessageListQuery = z.output<typeof messageListQuerySchema>;

// ---------------------------------------------------------------------------
// AI activity for one conversation (T-080): what the agent did last, shown in
// the thread. Never carries tool input.
// ---------------------------------------------------------------------------

export const AI_ACTIVITY_TOOL_CALL_LIMIT = 10;

export const aiActivityToolCallSchema = z.object({
  tool: z.string().min(1).max(100),
  ok: z.boolean(),
  errorCode: z.string().max(100).nullable(),
  durationMs: z.int().nonnegative(),
  at: conversationTimestampSchema,
});

export const aiActivitySchema = z.object({
  state: conversationStateSchema,
  handoffReason: z.string().max(500).nullable(),
  stateChangedAt: conversationTimestampSchema,
  lastAiMessageAt: conversationTimestampSchema.nullable(),
  lastAiMessagePreview: z.string().max(CONVERSATION_PREVIEW_LENGTH).nullable(),
  /** Newest first, at most `AI_ACTIVITY_TOOL_CALL_LIMIT`. */
  recentToolCalls: z.array(aiActivityToolCallSchema).max(AI_ACTIVITY_TOOL_CALL_LIMIT),
});

export type AiActivityToolCall = z.infer<typeof aiActivityToolCallSchema>;
export type AiActivity = z.infer<typeof aiActivitySchema>;

// ---------------------------------------------------------------------------
// Sales agent settings (T-079). One row per workspace.
// ---------------------------------------------------------------------------

export const MAX_POLICY_TEXT_LENGTH = 4000;

/** What `GET /api/v1/sales-agent/settings` returns. `policyText` is "" when none is set. */
export const salesAgentSettingsSchema = z.object({
  workspaceId: z.uuid(),
  /** New and reopened conversations start with the AI answering. */
  aiEnabled: z.boolean(),
  /** Delivery times, returns, payment/COD. The agent may only quote this. */
  policyText: z.string().max(MAX_POLICY_TEXT_LENGTH),
  /**
   * On: when the buyer confirms twice, the AI confirms the order itself (stock
   * is deducted). Off: the conversation waits for the seller's approval.
   */
  autoConfirmOrders: z.boolean(),
  /** Delivery charge added to every order the AI drafts. PKR. */
  shippingFee: moneySchema,
});

/** Body of `PUT /api/v1/sales-agent/settings`. */
export const salesAgentSettingsInputSchema = z.object({
  workspaceId: z.uuid(),
  aiEnabled: z.boolean(),
  policyText: z.string().max(MAX_POLICY_TEXT_LENGTH).default(""),
  autoConfirmOrders: z.boolean().default(false),
  shippingFee: moneySchema.default({ amountMinor: 0, currency: "PKR" }),
});

/** Body of `POST /api/v1/conversations/:id/order-approval` (S11): the seller's decision on an AI order. */
export const orderApprovalInputSchema = z.object({
  workspaceId: z.uuid(),
  orderId: z.uuid(),
  decision: z.enum(["approve", "reject"]),
});

export type OrderApprovalInput = z.input<typeof orderApprovalInputSchema>;
export type SalesAgentSettings = z.infer<typeof salesAgentSettingsSchema>;
export type SalesAgentSettingsInput = z.input<typeof salesAgentSettingsInputSchema>;
