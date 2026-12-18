"use client";

import * as React from "react";

import type { Conversation } from "@pakcommerce/shared/conversations";

import { ConversationCustomerPanel } from "./conversation-customer-panel";
import { ConversationInbox } from "./conversation-inbox";
import { ConversationOrders } from "./conversation-orders";
import { isWaitingApproval } from "./conversation-orders-model";
import { ConversationThread } from "./conversation-thread";
import { OrderApprovalCard } from "./order-approval-card";

const LIVE_POLL_MS = 5000;

/** Side-by-side WhatsApp Web layout: Chats (left), Thread (center), Orders & Customer (right). */
export function ConversationsSplitView({ selectedId }: { selectedId?: string }) {
  const [updated, setUpdated] = React.useState<Conversation | null>(null);
  const [refreshTick, setRefreshTick] = React.useState(0);
  const bumpRefresh = React.useCallback(() => setRefreshTick((tick) => tick + 1), []);

  // Quietly poll so incoming WhatsApp messages and AI replies appear without manual reload.
  React.useEffect(() => {
    const timer = setInterval(bumpRefresh, LIVE_POLL_MS);
    return () => clearInterval(timer);
  }, [bumpRefresh]);

  return (
    <div className="grid grid-cols-1 gap-3 lg:h-[calc(100dvh-9.75rem)] lg:min-h-[28rem] lg:grid-cols-12">
      <div className="min-h-0 lg:col-span-4">
        <ConversationInbox selectedId={selectedId} updatedConversation={updated} refreshTick={refreshTick} />
      </div>
      <div id="conversation-thread" className="min-h-0 lg:col-span-5">
        <ConversationThread
          key={selectedId ?? "none"}
          conversationId={selectedId}
          onConversationUpdated={setUpdated}
          refreshTick={refreshTick}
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
      </div>
      <div className="min-h-0 space-y-3 pb-12 lg:col-span-3 lg:overflow-y-auto lg:pr-1">
        <ConversationOrders
          key={`orders-${selectedId ?? "none"}`}
          conversationId={selectedId}
          updatedConversation={updated}
          refreshTick={refreshTick}
        />
        <ConversationCustomerPanel
          key={`customer-${selectedId ?? "none"}`}
          conversationId={selectedId}
          updatedConversation={updated}
        />
      </div>
    </div>
  );
}
