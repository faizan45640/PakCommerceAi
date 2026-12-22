import { aiMayReply } from "@pakcommerce/shared/conversations";

/**
 * May the AI run a WRITE tool in a conversation in this state?
 *
 * This is a fast pre-check on a state read moments earlier, so it can be stale:
 * a seller may take over between the read and the write. Every agent-facing
 * write tool (`createOrderDraft`, `confirmOrder`, `cancelOrderDraft`) MUST
 * re-check this atomically inside its database RPC under a row lock requiring
 * `state = 'ai_active'`, and treat zero affected rows as "ai_not_allowed".
 */
export function aiMayRunWriteTool(state: Parameters<typeof aiMayReply>[0]): boolean {
  return aiMayReply(state);
}
