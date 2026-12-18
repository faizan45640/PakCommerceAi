"use client";

import * as React from "react";

import { AlertCircle, Bot, Check, CheckCheck, Mic, Paperclip } from "lucide-react";
import type { Conversation, ConversationState, Message } from "@pakcommerce/shared/conversations";

import { StatusBadge } from "@/components/dashboard/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ApiRequestError } from "@/lib/api/api-client";
import {
  changeConversationState,
  fetchConversationById,
  fetchMessages,
  markConversationRead,
  sendConversationMessage,
} from "@/lib/api/conversations";
import { fetchCurrentWorkspace } from "@/lib/api/products";
import { cn } from "@/lib/utils";

import { AiStatusStrip } from "./ai-status-strip";
import {
  CONVERSATION_STATE_LABELS,
  CONVERSATION_STATE_TONES,
  buyerDisplayName,
  formatPhone,
} from "./conversation-display";
import {
  MESSAGE_STATUS_LABELS,
  availableStateActions,
  bubbleSide,
  appendNewer,
  groupByDay,
  mediaChip,
  messageTime,
  prependOlder,
  toChronological,
} from "./conversation-thread-model";

const PAGE_SIZE = 50;

/** The live thread for `conversationId`. Mount it with `key={conversationId}` so state resets per thread. */
export function ConversationThread({
  conversationId,
  onConversationUpdated,
  refreshTick = 0,
  renderApproval,
}: {
  conversationId?: string;
  /** Rendered above the composer when set; the parent decides when it has something to show. */
  renderApproval?: (conversation: Conversation) => React.ReactNode;
  /** Bumped by the parent to pull in new messages quietly. */
  refreshTick?: number;
  /** Called with the conversation returned by mark-as-read so the inbox row updates. */
  onConversationUpdated?: (conversation: Conversation) => void;
}) {
  const [workspaceId, setWorkspaceId] = React.useState<string | null>(null);
  const [conversation, setConversation] = React.useState<Conversation | null>(null);
  const [messages, setMessages] = React.useState<Message[]>([]);
  const [olderCursor, setOlderCursor] = React.useState<string | null>(null);
  const [isLoading, setIsLoading] = React.useState(Boolean(conversationId));
  const [isLoadingOlder, setIsLoadingOlder] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [olderError, setOlderError] = React.useState<string | null>(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  // Set before older messages are prepended so their height can be compensated.
  const prevHeight = React.useRef<number | null>(null);
  const initialScrollDone = React.useRef(false);
  const onUpdatedRef = React.useRef(onConversationUpdated);
  React.useEffect(() => {
    onUpdatedRef.current = onConversationUpdated;
  });
  const [notFound, setNotFound] = React.useState(false);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [pendingState, setPendingState] = React.useState<ConversationState | null>(null);
  const [stateError, setStateError] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState("");
  const [isSending, setIsSending] = React.useState(false);
  const [sendError, setSendError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!conversationId) return;
    let ignore = false;

    async function load(id: string) {
      setIsLoading(true);
      setErrorMessage(null);
      setNotFound(false);
      try {
        const workspace = await fetchCurrentWorkspace();
        const [loaded, page] = await Promise.all([
          fetchConversationById(workspace.id, id),
          fetchMessages(id, { workspaceId: workspace.id, limit: PAGE_SIZE }),
        ]);
        if (ignore) return;
        setWorkspaceId(workspace.id);
        setConversation(loaded);
        setMessages(toChronological(page.items));
        setOlderCursor(page.nextCursor ?? null);

        if (loaded.unreadCount > 0) {
          try {
            const read = await markConversationRead(workspace.id, id);
            if (!ignore) {
              setConversation(read);
              onUpdatedRef.current?.(read);
            }
          } catch {
            // Not critical: the badge stays until the next open.
          }
        }
      } catch (err: unknown) {
        if (ignore) return;
        if (err instanceof ApiRequestError && err.status === 404) setNotFound(true);
        else setErrorMessage(err instanceof Error ? err.message : "Failed to load conversation.");
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    void load(conversationId);
    return () => {
      ignore = true;
    };
  }, [conversationId, reloadKey]);

  // Quiet refresh (no spinner): new messages and the latest state, when the parent asks.
  React.useEffect(() => {
    if (refreshTick === 0 || !conversationId || !workspaceId) return;
    let ignore = false;
    Promise.all([
      fetchConversationById(workspaceId, conversationId),
      fetchMessages(conversationId, { workspaceId, limit: PAGE_SIZE }),
    ])
      .then(async ([fresh, page]) => {
        if (ignore) return;
        let next = fresh;
        if (fresh.unreadCount > 0 && workspaceId && conversationId) {
          try {
            next = await markConversationRead(workspaceId, conversationId);
            onUpdatedRef.current?.(next);
          } catch {
            // Best effort; next tick retries.
          }
        }
        if (ignore) return;
        setConversation(next);
        setMessages((current) => appendNewer(current, page.items));
        requestAnimationFrame(() => {
          const el = scrollRef.current;
          if (el) el.scrollTop = el.scrollHeight;
        });
      })
      .catch(() => {
        // Best effort; the next tick tries again.
      });
    return () => {
      ignore = true;
    };
  }, [refreshTick, conversationId, workspaceId]);

  async function changeState(to: ConversationState) {
    if (!conversationId || !workspaceId || pendingState) return;
    setPendingState(to);
    setStateError(null);
    try {
      const updated = await changeConversationState(workspaceId, conversationId, to);
      setConversation(updated);
      onUpdatedRef.current?.(updated);
    } catch (err: unknown) {
      setStateError(err instanceof Error ? err.message : "Could not change the conversation state.");
    } finally {
      setPendingState(null);
    }
  }

  async function sendReply() {
    const body = draft.trim();
    if (!conversationId || !workspaceId || !body || isSending) return;
    setIsSending(true);
    setSendError(null);
    try {
      const sent = await sendConversationMessage(workspaceId, conversationId, body);
      setMessages((current) => [...current, sent]);
      setDraft("");
      // Keep the inbox row's preview in step.
      setConversation((current) =>
        current ? { ...current, lastMessagePreview: body.slice(0, 160), lastMessageSender: "seller" } : current,
      );
      requestAnimationFrame(() => {
        const el = scrollRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      });
    } catch (err: unknown) {
      setSendError(err instanceof Error ? err.message : "Could not send the message.");
      // 409: the conversation state changed elsewhere. Refetch it so the compose box hides.
      // 422/502 stay inline above; nothing else reloads.
      if (err instanceof ApiRequestError && err.status === 409) {
        try {
          const fresh = await fetchConversationById(workspaceId, conversationId);
          setConversation(fresh);
          onUpdatedRef.current?.(fresh);
        } catch {
          // The error above is enough.
        }
      }
    } finally {
      setIsSending(false);
    }
  }

  async function loadOlder() {
    if (!conversationId || !workspaceId || !olderCursor) return;
    setIsLoadingOlder(true);
    setOlderError(null);
    prevHeight.current = scrollRef.current?.scrollHeight ?? null;
    try {
      const page = await fetchMessages(conversationId, { workspaceId, limit: PAGE_SIZE, cursor: olderCursor });
      setMessages((current) => prependOlder(current, page.items));
      setOlderCursor(page.nextCursor ?? null);
    } catch (err: unknown) {
      prevHeight.current = null;
      setOlderError(err instanceof Error ? err.message : "Failed to load older messages.");
    } finally {
      setIsLoadingOlder(false);
    }
  }

  // Newest message at the bottom on first load; keep the reader's place when older ones arrive.
  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (prevHeight.current !== null) {
      el.scrollTop += el.scrollHeight - prevHeight.current;
      prevHeight.current = null;
    } else if (!initialScrollDone.current && messages.length > 0) {
      el.scrollTop = el.scrollHeight;
      initialScrollDone.current = true;
    }
  }, [messages, conversation]);

  if (!conversationId) {
    return (
      <Card>
        <CardContent className="py-16 text-center text-muted-foreground text-sm">
          Select a conversation to read the thread.
        </CardContent>
      </Card>
    );
  }

  if (isLoading) {
    return (
      <Card>
        <CardContent className="flex flex-col gap-3 py-6" aria-busy="true">
          <div className="h-6 w-48 animate-pulse rounded bg-muted" />
          <div className="h-48 animate-pulse rounded-lg bg-muted/40" />
        </CardContent>
      </Card>
    );
  }

  if (notFound || errorMessage || !conversation) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
          <AlertCircle className="size-8 text-destructive" />
          <h2 className="font-semibold text-base">
            {notFound ? "Conversation not found" : "Could not load conversation"}
          </h2>
          <p className="max-w-md text-muted-foreground text-sm">
            {notFound
              ? "It may have been removed, or it belongs to another workspace."
              : (errorMessage ?? "Something went wrong.")}
          </p>
          {notFound ? null : (
            <Button variant="outline" size="sm" onClick={() => setReloadKey((key) => key + 1)}>
              Retry
            </Button>
          )}
        </CardContent>
      </Card>
    );
  }

  const name = buyerDisplayName(conversation);
  const phone = formatPhone(conversation.buyerPhone);
  const days = groupByDay(messages);

  return (
    <Card className="flex h-full flex-col overflow-hidden">
      <CardHeader className="shrink-0 border-b bg-[#008069]/10 dark:bg-[#202c33]/70">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#00a884] font-semibold text-white text-xs">
              {name.slice(0, 2).toUpperCase()}
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{name}</span>
              {name !== phone ? <span className="font-normal text-muted-foreground text-xs">{phone}</span> : null}
            </span>
          </span>
          <StatusBadge
            label={CONVERSATION_STATE_LABELS[conversation.state]}
            tone={CONVERSATION_STATE_TONES[conversation.state]}
            className="normal-case"
          />
        </CardTitle>
        {workspaceId ? (
          <AiStatusStrip
            workspaceId={workspaceId}
            conversation={conversation}
            refreshKey={`${reloadKey}:${conversation.state}:${conversation.lastMessageSender ?? ""}:${messages.at(-1)?.id ?? ""}`}
          />
        ) : null}
        <div className="flex flex-wrap items-center gap-2" aria-label="Conversation controls">
          {availableStateActions(conversation.state).map((action) => (
            <Button
              key={action.to}
              size="sm"
              variant={action.to === "human_takeover" ? "default" : "outline"}
              disabled={pendingState !== null}
              onClick={() => void changeState(action.to)}
            >
              {pendingState === action.to ? "Saving..." : action.label}
            </Button>
          ))}
        </div>
        {stateError ? (
          <p role="alert" className="text-destructive text-xs">
            {stateError}
          </p>
        ) : null}
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 flex-col gap-3 pt-3">
        <div
          ref={scrollRef}
          className="flex min-h-[20rem] flex-1 flex-col gap-3 overflow-y-auto rounded-lg border bg-[#efeae2] p-3 dark:bg-[#0b141a]"
        >
          {olderError ? (
            <p role="alert" className="text-center text-destructive text-xs">
              {olderError}
            </p>
          ) : null}
          {olderCursor ? (
            <Button
              variant="outline"
              size="sm"
              className="self-center bg-white/90 dark:bg-[#182229]"
              onClick={() => void loadOlder()}
              disabled={isLoadingOlder}
            >
              {isLoadingOlder ? "Loading..." : olderError ? "Retry" : "Load older messages"}
            </Button>
          ) : null}
          {messages.length === 0 ? (
            <p className="py-8 text-center text-muted-foreground text-sm">No messages in this conversation yet.</p>
          ) : (
            days.map((day) => (
              <section key={day.key} className="flex flex-col gap-2">
                <div className="self-center rounded-md bg-white/90 px-3 py-0.5 font-medium text-[11px] text-zinc-600 shadow-xs dark:bg-[#182229] dark:text-zinc-300">
                  {day.label}
                </div>
                {day.messages.map((message) => (
                  <MessageBubble key={message.id} message={message} />
                ))}
              </section>
            ))
          )}
        </div>

        {renderApproval?.(conversation)}

        {conversation.state === "human_takeover" ? (
          <form
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void sendReply();
            }}
          >
            <textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void sendReply();
                }
              }}
              maxLength={4096}
              rows={2}
              disabled={isSending}
              placeholder="Write a reply... (Enter to send, Shift+Enter for a new line)"
              aria-label="Reply"
              className="w-full resize-none rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <div className="flex items-center justify-between gap-2">
              {sendError ? (
                <p role="alert" className="text-destructive text-xs">
                  {sendError}
                </p>
              ) : (
                <span />
              )}
              <Button
                type="submit"
                size="sm"
                className="bg-[#00a884] text-white hover:bg-[#008f72]"
                disabled={isSending || draft.trim() === ""}
              >
                {isSending ? "Sending..." : "Send"}
              </Button>
            </div>
          </form>
        ) : (
          <p className="px-1 text-muted-foreground text-xs">
            To reply as the seller, take over this conversation first.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function MessageStatusTicks({ status }: { status: Message["status"] }) {
  if (status === "failed") {
    return (
      <span className="font-medium text-[10px] text-destructive" title={MESSAGE_STATUS_LABELS[status]}>
        Failed
      </span>
    );
  }
  if (status === "read") {
    return <CheckCheck className="size-3.5 text-[#53bdeb]" aria-label={MESSAGE_STATUS_LABELS[status]} />;
  }
  if (status === "delivered") {
    return <CheckCheck className="size-3.5 text-zinc-500 dark:text-zinc-300" aria-label={MESSAGE_STATUS_LABELS[status]} />;
  }
  return <Check className="size-3.5 text-zinc-500 dark:text-zinc-300" aria-label={MESSAGE_STATUS_LABELS[status]} />;
}

function MessageBubble({ message }: { message: Message }) {
  const side = bubbleSide(message.sender);

  if (side === "center") {
    return (
      <div className="self-center rounded-md bg-white/80 px-2.5 py-1 text-center text-[11px] text-zinc-600 italic shadow-xs dark:bg-[#182229] dark:text-zinc-300">
        {message.body}
        <span className="ml-2 not-italic text-[10px] opacity-75">{messageTime(message.createdAt)}</span>
      </div>
    );
  }

  const isAi = message.sender === "ai";
  const outbound = message.direction === "outbound";

  return (
    <div className={cn("flex max-w-[82%] flex-col gap-0.5", side === "left" ? "items-start" : "items-end self-end")}>
      <div
        className={cn(
          "flex flex-col gap-1 rounded-lg px-3 py-2 text-sm shadow-xs",
          side === "left"
            ? "rounded-tl-none bg-white text-zinc-900 dark:bg-[#202c33] dark:text-zinc-100"
            : "rounded-tr-none bg-[#d9fdd3] text-zinc-900 dark:bg-[#005c4b] dark:text-zinc-100",
        )}
      >
        {isAi ? (
          <span className="inline-flex w-fit items-center gap-1 rounded-full bg-emerald-700/15 px-1.5 py-0.5 font-medium text-[10px] text-emerald-900 dark:bg-emerald-200/15 dark:text-emerald-200">
            <Bot className="size-3" />
            AI Agent
          </span>
        ) : null}
        {message.media.map((media, index) => {
          const chip = mediaChip(media);
          const content = (
            <>
              {chip.label === "Voice note" ? <Mic className="size-3" /> : <Paperclip className="size-3" />}
              {chip.label}
            </>
          );
          const className = "inline-flex w-fit items-center gap-1 rounded-full border border-current/30 px-2 py-0.5 text-xs";
          return chip.href ? (
            <a key={index} href={chip.href} target="_blank" rel="noreferrer noopener" className={className}>
              {content}
            </a>
          ) : (
            <span key={index} className={className}>
              {content}
            </span>
          );
        })}
        {message.body ? <p className="whitespace-pre-wrap break-words">{message.body}</p> : null}
        <span className="mt-0.5 flex items-center justify-end gap-1 text-[10px] text-zinc-500 dark:text-zinc-300/80">
          {messageTime(message.createdAt)}
          {outbound ? <MessageStatusTicks status={message.status} /> : null}
        </span>
      </div>
    </div>
  );
}
