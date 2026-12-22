"use client";

import * as React from "react";

import {
  AlertCircle,
  Bot,
  Check,
  CheckCheck,
  MessageSquare,
  MoreHorizontal,
  PanelRight,
  Paperclip,
  RotateCcw,
  Send,
  Trash2,
} from "lucide-react";
import type { Conversation, ConversationState, Message } from "@pakcommerce/shared/conversations";
import { toast } from "sonner";

import { StatusBadge } from "@/components/dashboard/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ApiRequestError } from "@/lib/api/api-client";
import {
  changeConversationState,
  fetchConversationById,
  fetchMessages,
  markConversationRead,
  resetConversation,
  resetConversationCustomer,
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
  appendNewer,
  availableStateActions,
  bubbleSide,
  groupByDay,
  mediaChip,
  messageTime,
  prependOlder,
  toChronological,
} from "./conversation-thread-model";
import { VoiceNoteBubble } from "./voice-note-bubble";

const PAGE_SIZE = 50;

/** The live thread for `conversationId`. Mount it with `key={conversationId}` so state resets per thread. */
export function ConversationThread({
  conversationId,
  onConversationUpdated,
  onCustomerReset,
  refreshTick = 0,
  renderApproval,
  inspectorOpen = true,
  onToggleInspector,
}: {
  conversationId?: string;
  renderApproval?: (conversation: Conversation) => React.ReactNode;
  refreshTick?: number;
  onConversationUpdated?: (conversation: Conversation) => void;
  onCustomerReset?: () => void;
  inspectorOpen?: boolean;
  onToggleInspector?: () => void;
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
  const prevHeight = React.useRef<number | null>(null);
  const initialScrollDone = React.useRef(false);
  const onUpdatedRef = React.useRef(onConversationUpdated);
  React.useEffect(() => {
    onUpdatedRef.current = onConversationUpdated;
  });
  const [notFound, setNotFound] = React.useState(false);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [pendingState, setPendingState] = React.useState<ConversationState | null>(null);
  const [isResetting, setIsResetting] = React.useState(false);
  const [customerResetOpen, setCustomerResetOpen] = React.useState(false);
  const [isResettingCustomer, setIsResettingCustomer] = React.useState(false);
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
            // Badge stays until next open.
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
            // Next tick retries.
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
        // Next tick retries.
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

  async function resetThread() {
    if (!conversationId || !workspaceId || isResetting) return;
    setIsResetting(true);
    setStateError(null);
    try {
      const fresh = await resetConversation(workspaceId, conversationId);
      setConversation(fresh);
      setMessages([]);
      setOlderCursor(null);
      setDraft("");
      onUpdatedRef.current?.(fresh);
      toast.success("Chat & agent memory reset");
    } catch (err: unknown) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not reset this chat.");
    } finally {
      setIsResetting(false);
    }
  }

  async function wipeCustomer() {
    if (!conversationId || !workspaceId || isResettingCustomer) return;
    setIsResettingCustomer(true);
    setStateError(null);
    try {
      const result = await resetConversationCustomer(workspaceId, conversationId);
      setCustomerResetOpen(false);
      const parts = [
        `${result.deletedConversations} chat${result.deletedConversations === 1 ? "" : "s"}`,
        `${result.deletedOrders} order${result.deletedOrders === 1 ? "" : "s"}`,
      ];
      if (result.restockedVariants > 0) {
        parts.push(`${result.restockedVariants} item${result.restockedVariants === 1 ? "" : "s"} restocked`);
      }
      toast.success(`Customer wiped (${parts.join(", ")})`);
      onCustomerReset?.();
    } catch (err: unknown) {
      toast.error(err instanceof ApiRequestError ? err.message : "Could not reset this customer.");
    } finally {
      setIsResettingCustomer(false);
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
      setConversation((current) =>
        current ? { ...current, lastMessagePreview: body.slice(0, 160), lastMessageSender: "seller" } : current,
      );
      requestAnimationFrame(() => {
        const el = scrollRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      });
    } catch (err: unknown) {
      setSendError(err instanceof Error ? err.message : "Could not send the message.");
      if (err instanceof ApiRequestError && err.status === 409) {
        try {
          const fresh = await fetchConversationById(workspaceId, conversationId);
          setConversation(fresh);
          onUpdatedRef.current?.(fresh);
        } catch {
          // Inline error above is enough.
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
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-[#f7f5f2] px-6 text-center dark:bg-[#0b141a]">
        <div className="flex size-12 items-center justify-center rounded-2xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
          <MessageSquare className="size-6" />
        </div>
        <div className="space-y-1">
          <p className="font-medium text-sm">Select a conversation</p>
          <p className="max-w-xs text-muted-foreground text-xs">
            Choose a WhatsApp chat from the left to view messages, approve AI orders, or take over.
          </p>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="flex h-full flex-col" aria-busy="true">
        <div className="flex h-14 items-center gap-3 border-b px-4">
          <div className="size-8 animate-pulse rounded-full bg-muted" />
          <div className="space-y-1.5">
            <div className="h-3 w-32 animate-pulse rounded bg-muted" />
            <div className="h-2.5 w-24 animate-pulse rounded bg-muted/70" />
          </div>
        </div>
        <div className="flex-1 bg-[#efeae2]/60 p-4 dark:bg-[#0b141a]" />
      </div>
    );
  }

  if (notFound || errorMessage || !conversation) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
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
      </div>
    );
  }

  const name = buyerDisplayName(conversation);
  const phone = formatPhone(conversation.buyerPhone);
  const days = groupByDay(messages);
  const actions = availableStateActions(conversation.state);
  const primaryAction = actions.find((a) => a.to === "human_takeover") ?? actions.find((a) => a.to === "ai_active") ?? null;
  const secondaryActions = primaryAction ? actions.filter((a) => a.to !== primaryAction.to) : actions;
  const canTakeOver = actions.some((a) => a.to === "human_takeover");

  return (
    <div className="flex h-full flex-col">
      {/* Slim single-row thread header */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b bg-card px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-emerald-600 font-semibold text-white text-xs">
            {name.slice(0, 2).toUpperCase()}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate font-medium text-sm">{name}</span>
              <StatusBadge
                label={CONVERSATION_STATE_LABELS[conversation.state]}
                tone={CONVERSATION_STATE_TONES[conversation.state]}
                className="hidden h-4 px-1.5 text-[10px] normal-case sm:inline-flex"
              />
            </div>
            {name !== phone ? <p className="truncate text-muted-foreground text-[11px]">{phone}</p> : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5" aria-label="Conversation controls">
          {primaryAction ? (
            <Button
              size="sm"
              className={cn(
                "h-7 px-2.5 text-xs",
                primaryAction.to === "human_takeover"
                  ? "bg-emerald-600 text-white hover:bg-emerald-700"
                  : "",
              )}
              variant={primaryAction.to === "human_takeover" ? "default" : "outline"}
              disabled={pendingState !== null}
              onClick={() => void changeState(primaryAction.to)}
            >
              {pendingState === primaryAction.to ? "Saving…" : primaryAction.label}
            </Button>
          ) : null}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="size-7 text-muted-foreground" aria-label="More actions">
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {secondaryActions.map((action) => (
                <DropdownMenuItem
                  key={action.to}
                  disabled={pendingState !== null || isResetting}
                  onClick={() => void changeState(action.to)}
                >
                  {action.label}
                </DropdownMenuItem>
              ))}
              {secondaryActions.length > 0 ? <DropdownMenuSeparator /> : null}
              <DropdownMenuItem
                disabled={isResetting || isResettingCustomer}
                className="text-destructive focus:text-destructive"
                onClick={() => void resetThread()}
              >
                <RotateCcw className="mr-2 size-3.5" />
                {isResetting ? "Resetting…" : "Reset chat"}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={isResetting || isResettingCustomer}
                className="text-destructive focus:text-destructive"
                onClick={() => setCustomerResetOpen(true)}
              >
                <Trash2 className="mr-2 size-3.5" />
                Reset customer (wipe all)
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <Dialog open={customerResetOpen} onOpenChange={setCustomerResetOpen}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Reset customer &amp; wipe all data?</DialogTitle>
                <DialogDescription>
                  This will permanently delete <strong>{buyerDisplayName(conversation)}</strong>, all of their chats
                  and AI memory, and all of their orders. Stock from locally confirmed orders will be added back and
                  synced to connected stores.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" onClick={() => setCustomerResetOpen(false)} disabled={isResettingCustomer}>
                  Cancel
                </Button>
                <Button variant="destructive" onClick={() => void wipeCustomer()} disabled={isResettingCustomer}>
                  {isResettingCustomer ? "Wiping…" : "Yes, wipe customer"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {onToggleInspector ? (
            <Button
              variant={inspectorOpen ? "secondary" : "ghost"}
              size="icon"
              className="size-7 text-muted-foreground"
              onClick={onToggleInspector}
              aria-label={inspectorOpen ? "Hide customer details" : "Show customer details"}
              aria-pressed={inspectorOpen}
            >
              <PanelRight className="size-4" />
            </Button>
          ) : null}
        </div>
      </header>

      {stateError ? (
        <div role="alert" className="border-b bg-destructive/10 px-4 py-1.5 text-destructive text-xs">
          {stateError}
        </div>
      ) : null}

      {workspaceId ? (
        <AiStatusStrip
          workspaceId={workspaceId}
          conversation={conversation}
          refreshKey={`${reloadKey}:${conversation.state}:${conversation.lastMessageSender ?? ""}:${messages.at(-1)?.id ?? ""}`}
        />
      ) : null}

      {/* Edge-to-edge chat canvas */}
      <div
        ref={scrollRef}
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-[#efeae2] px-4 py-4 dark:bg-[#0b141a]"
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
            className="h-7 self-center rounded-full bg-white/90 px-3 text-xs shadow-xs dark:bg-[#182229]"
            onClick={() => void loadOlder()}
            disabled={isLoadingOlder}
          >
            {isLoadingOlder ? "Loading…" : olderError ? "Retry" : "Load older messages"}
          </Button>
        ) : null}
        {messages.length === 0 ? (
          <p className="py-12 text-center text-muted-foreground text-xs">No messages in this conversation yet.</p>
        ) : (
          days.map((day) => (
            <section key={day.key} className="flex flex-col gap-1.5">
              <div className="my-1 self-center rounded-full bg-white/85 px-3 py-0.5 font-medium text-[11px] text-zinc-600 shadow-2xs dark:bg-[#182229] dark:text-zinc-300">
                {day.label}
              </div>
              {day.messages.map((message) => (
                <MessageBubble key={message.id} message={message} workspaceId={workspaceId} />
              ))}
            </section>
          ))
        )}
      </div>

      {/* Inline AI approval card docked neatly above composer */}
      {(() => {
        const approval = renderApproval?.(conversation);
        return approval ? <div className="shrink-0 border-t bg-card px-3 py-2.5">{approval}</div> : null;
      })()}

      {/* Sleek composer footer */}
      <footer className="shrink-0 border-t bg-card px-3 py-2.5">
        {conversation.state === "human_takeover" ? (
          <form
            className="flex flex-col gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              void sendReply();
            }}
          >
            {sendError ? (
              <p role="alert" className="px-1 text-destructive text-xs">
                {sendError}
              </p>
            ) : null}
            <div className="flex items-end gap-2 rounded-2xl border bg-muted/40 p-1.5 pl-3.5 focus-within:border-ring focus-within:bg-background">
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
                rows={1}
                disabled={isSending}
                placeholder="Write a reply… (Enter to send)"
                aria-label="Reply"
                className="max-h-28 min-h-8 flex-1 resize-none bg-transparent py-1.5 text-sm leading-5 outline-none placeholder:text-muted-foreground/75"
              />
              <Button
                type="submit"
                size="icon"
                aria-label="Send reply"
                className="size-8 shrink-0 rounded-full bg-emerald-600 text-white hover:bg-emerald-700"
                disabled={isSending || draft.trim() === ""}
              >
                <Send className="size-3.5" />
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex items-center justify-between gap-3 rounded-xl bg-muted/50 px-3 py-2 text-xs">
            <span className="text-muted-foreground">
              {conversation.state === "ai_active"
                ? "AI is handling this chat. Take over to reply manually."
                : "Take over this conversation to send a reply."}
            </span>
            {canTakeOver ? (
              <Button
                size="sm"
                variant="outline"
                className="h-7 shrink-0 text-xs"
                disabled={pendingState !== null}
                onClick={() => void changeState("human_takeover")}
              >
                Take over
              </Button>
            ) : null}
          </div>
        )}
      </footer>
    </div>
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

function MessageBubble({ message, workspaceId }: { message: Message; workspaceId?: string | null }) {
  const side = bubbleSide(message.sender);

  if (side === "center") {
    return (
      <div className="my-0.5 self-center rounded-full bg-white/80 px-3 py-0.5 text-center text-[11px] text-zinc-600 shadow-2xs dark:bg-[#182229] dark:text-zinc-300">
        {message.body}
        <span className="ml-2 text-[10px] opacity-70">{messageTime(message.createdAt)}</span>
      </div>
    );
  }

  const isAi = message.sender === "ai";
  const outbound = message.direction === "outbound";

  return (
    <div className={cn("flex max-w-[80%] flex-col", side === "left" ? "items-start" : "items-end self-end")}>
      <div
        className={cn(
          "flex flex-col gap-1 rounded-2xl px-3.5 py-2 text-[13.5px] leading-relaxed shadow-2xs",
          side === "left"
            ? "rounded-tl-sm bg-white text-zinc-900 dark:bg-[#202c33] dark:text-zinc-100"
            : isAi
              ? "rounded-tr-sm bg-[#d9fdd3] text-zinc-900 dark:bg-[#005c4b] dark:text-zinc-100"
              : "rounded-tr-sm bg-emerald-600 text-white dark:bg-emerald-700",
        )}
      >
        {isAi ? (
          <span className="inline-flex w-fit items-center gap-1 rounded-full bg-emerald-800/10 px-1.5 py-0.5 font-medium text-[10px] text-emerald-900 dark:bg-emerald-100/15 dark:text-emerald-100">
            <Bot className="size-2.5" />
            AI Agent
          </span>
        ) : null}
        {message.media.map((media, index) => {
          const chip = mediaChip(media);
          if (media.contentType.toLowerCase().startsWith("audio/")) {
            return (
              <VoiceNoteBubble
                key={index}
                url={media.url}
                contentType={media.contentType}
                transcript={media.transcript}
                inverted={side === "right" && !isAi}
                workspaceId={workspaceId}
                conversationId={message.conversationId}
                messageId={message.id}
                mediaIndex={index}
              />
            );
          }
          const content = (
            <>
              <Paperclip className="size-3" />
              {chip.label}
            </>
          );
          const className = "inline-flex w-fit items-center gap-1 rounded-full border border-current/25 px-2 py-0.5 text-xs";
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
        <span
          className={cn(
            "flex items-center justify-end gap-1 text-[10px]",
            side === "right" && !isAi ? "text-white/80" : "text-zinc-500 dark:text-zinc-300/80",
          )}
        >
          {messageTime(message.createdAt)}
          {outbound ? <MessageStatusTicks status={message.status} /> : null}
        </span>
      </div>
    </div>
  );
}
