"use client";

import * as React from "react";

import { useRouter } from "next/navigation";
import type { Conversation } from "@pakcommerce/shared/conversations";

import { ConversationCustomerPanel } from "./conversation-customer-panel";
import { ConversationInbox } from "./conversation-inbox";
import { ConversationOrders } from "./conversation-orders";
import { isWaitingApproval } from "./conversation-orders-model";
import { ConversationThread } from "./conversation-thread";
import { OrderApprovalCard } from "./order-approval-card";

const LIVE_POLL_MS = 5000;

/**
 * Unified WhatsApp Web × Linear split shell:
 * Chats (left rail) | Thread (flex-1 center) | Collapsible Inspector (right rail).
 */
export function ConversationsSplitView({ selectedId }: { selectedId?: string }) {
  const router = useRouter();
  const [updated, setUpdated] = React.useState<Conversation | null>(null);
  const [refreshTick, setRefreshTick] = React.useState(0);
  const [inspectorOpen, setInspectorOpen] = React.useState(true);
  const bumpRefresh = React.useCallback(() => setRefreshTick((tick) => tick + 1), []);

  // Quietly poll so incoming WhatsApp messages and AI replies appear without manual reload.
  React.useEffect(() => {
    const timer = setInterval(bumpRefresh, LIVE_POLL_MS);
    return () => clearInterval(timer);
  }, [bumpRefresh]);

  return (
    <div className="flex flex-col overflow-hidden rounded-xl border bg-card shadow-xs lg:h-[calc(100dvh-9.5rem)] lg:min-h-[26rem] lg:flex-row">
      <aside className="flex min-h-[18rem] w-full shrink-0 flex-col border-b lg:h-full lg:min-h-0 lg:w-[290px] lg:border-r lg:border-b-0 xl:w-[320px]">
        <ConversationInbox selectedId={selectedId} updatedConversation={updated} refreshTick={refreshTick} />
      </aside>

      <main id="conversation-thread" className="flex min-h-[28rem] min-w-0 flex-1 flex-col lg:h-full lg:min-h-0">
        <ConversationThread
          key={selectedId ?? "none"}
          conversationId={selectedId}
          onConversationUpdated={setUpdated}
          onCustomerReset={() => {
            setUpdated(null);
            bumpRefresh();
            router.push("/dashboard/conversations");
          }}
          refreshTick={refreshTick}
          inspectorOpen={inspectorOpen}
          onToggleInspector={() => setInspectorOpen((open) => !open)}
          renderApproval={(conversation) =>
            isWaitingApproval(conversation) ? (
              <OrderApprovalCard
                key={conversation.id}
                conversation={conversation}
                onDecided={(next) => {
                  setUpdated(next);
                  bumpRefresh();
                }}
              />
            ) : null
          }
        />
      </main>

      {selectedId && inspectorOpen ? (
        <aside className="flex w-full shrink-0 flex-col divide-y overflow-y-auto border-t bg-muted/15 lg:h-full lg:w-[272px] lg:border-t-0 lg:border-l xl:w-[300px]">
          <ConversationCustomerPanel
            key={`customer-${selectedId}`}
            conversationId={selectedId}
            updatedConversation={updated}
            refreshTick={refreshTick}
          />
          <ConversationOrders
            key={`orders-${selectedId}`}
            conversationId={selectedId}
            updatedConversation={updated}
            refreshTick={refreshTick}
          />
        </aside>
      ) : null}
    </div>
  );
}
