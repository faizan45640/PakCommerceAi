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

/** Inbox on the left, the selected WhatsApp thread in the middle, customer & orders on the right. */
export function ConversationsSplitView({ selectedId }: { selectedId?: string }) {
  // A row the thread changed (marked read); the inbox swaps it in.
  const [updated, setUpdated] = React.useState<Conversation | null>(null);
  const [refreshTick, setRefreshTick] = React.useState(0);
  const bumpRefresh = React.useCallback(() => setRefreshTick((tick) => tick + 1), []);

  // Quietly poll so incoming WhatsApp messages and AI replies appear without manual reload.
  React.useEffect(() => {
    const timer = setInterval(bumpRefresh, LIVE_POLL_MS);
    return () => clearInterval(timer);
  }, [bumpRefresh]);

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
      <div className="xl:col-span-4">
        <ConversationInbox selectedId={selectedId} updatedConversation={updated} refreshTick={refreshTick} />
      </div>
      <div className="xl:col-span-5">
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
      <div className="flex flex-col gap-4 xl:col-span-3">
        <ConversationCustomerPanel
          key={selectedId ?? "none"}
          conversationId={selectedId}
          updatedConversation={updated}
        />
        <ConversationOrders
          key={selectedId ?? "none"}
          conversationId={selectedId}
          updatedConversation={updated}
          refreshTick={refreshTick}
        />
      </div>
    </div>
  );
}
