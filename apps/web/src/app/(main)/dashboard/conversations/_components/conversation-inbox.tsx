"use client";

import * as React from "react";

import { usePathname, useRouter } from "next/navigation";
import { MessageSquare, Search, SlidersHorizontal, X } from "lucide-react";
import type { Conversation, ConversationState } from "@pakcommerce/shared/conversations";
import { conversationStateValues } from "@pakcommerce/shared/conversations";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { fetchConversations } from "@/lib/api/conversations";
import { fetchCurrentWorkspace } from "@/lib/api/products";
import { cn } from "@/lib/utils";

import {
  CONVERSATION_STATE_LABELS,
  MESSAGE_SENDER_LABELS,
  buyerDisplayName,
  formatPhone,
  relativeTime,
} from "./conversation-display";

const PAGE_SIZE = 25;

type QuickFilter = "all" | "ai_active" | "human_takeover" | "waiting_approval" | "unread";

const QUICK_FILTERS: { id: QuickFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "ai_active", label: "AI" },
  { id: "human_takeover", label: "You" },
  { id: "waiting_approval", label: "Approval" },
  { id: "unread", label: "Unread" },
];

const STATE_DOT_COLORS: Record<ConversationState, string> = {
  ai_active: "bg-emerald-500",
  waiting_approval: "bg-amber-500",
  human_takeover: "bg-sky-500",
  open: "bg-zinc-400",
  closed: "bg-zinc-300 dark:bg-zinc-600",
};

interface ConversationInboxProps {
  selectedId?: string;
  updatedConversation?: Conversation | null;
  refreshTick?: number;
}

export function ConversationInbox({ selectedId, updatedConversation, refreshTick = 0 }: ConversationInboxProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [workspaceId, setWorkspaceId] = React.useState<string | null>(null);
  const [items, setItems] = React.useState<Conversation[]>([]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [isLoadingMore, setIsLoadingMore] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = React.useState<string | null>(null);
  const generation = React.useRef(0);
  const [reloadKey, setReloadKey] = React.useState(0);

  const [search, setSearch] = React.useState("");
  const [debouncedSearch, setDebouncedSearch] = React.useState("");
  const [states, setStates] = React.useState<ConversationState[]>([]);
  const [unreadOnly, setUnreadOnly] = React.useState(false);

  React.useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  React.useEffect(() => {
    let ignore = false;
    fetchCurrentWorkspace()
      .then((workspace) => {
        if (!ignore) setWorkspaceId(workspace.id);
      })
      .catch((err: unknown) => {
        if (ignore) return;
        setErrorMessage(err instanceof Error ? err.message : "Failed to load conversations.");
        setIsLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [reloadKey]);

  React.useEffect(() => {
    if (!workspaceId) return;
    let ignore = false;
    generation.current += 1;

    async function load(id: string) {
      setIsLoading(true);
      setIsLoadingMore(false);
      setErrorMessage(null);
      setLoadMoreError(null);
      try {
        const data = await fetchConversations({
          workspaceId: id,
          query: debouncedSearch,
          states,
          unreadOnly,
          limit: PAGE_SIZE,
        });
        if (ignore) return;
        setItems(data.items);
        setNextCursor(data.nextCursor ?? null);
      } catch (err: unknown) {
        if (!ignore) setErrorMessage(err instanceof Error ? err.message : "Failed to load conversations.");
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    void load(workspaceId);
    return () => {
      ignore = true;
    };
  }, [workspaceId, debouncedSearch, states, unreadOnly, reloadKey]);

  React.useEffect(() => {
    if (refreshTick === 0 || !workspaceId) return;
    let ignore = false;
    fetchConversations({ workspaceId, query: debouncedSearch, states, unreadOnly, limit: PAGE_SIZE })
      .then((data) => {
        if (ignore) return;
        setItems(data.items);
        setNextCursor(data.nextCursor ?? null);
      })
      .catch(() => {
        // Best effort; the next tick tries again.
      });
    return () => {
      ignore = true;
    };
    // Only a new tick should trigger this; filters have their own load above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTick]);

  async function loadMore() {
    if (!workspaceId || !nextCursor) return;
    const token = generation.current;
    setIsLoadingMore(true);
    setLoadMoreError(null);
    try {
      const data = await fetchConversations({
        workspaceId,
        query: debouncedSearch,
        states,
        unreadOnly,
        limit: PAGE_SIZE,
        cursor: nextCursor,
      });
      if (token !== generation.current) return;
      setItems((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...data.items.filter((item) => !seen.has(item.id))];
      });
      setNextCursor(data.nextCursor ?? null);
    } catch (err: unknown) {
      if (token === generation.current) {
        setLoadMoreError(err instanceof Error ? err.message : "Failed to load more conversations.");
      }
    } finally {
      if (token === generation.current) setIsLoadingMore(false);
    }
  }

  function select(id: string) {
    router.replace(`${pathname}?c=${encodeURIComponent(id)}`, { scroll: false });
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      document.getElementById("conversation-thread")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function toggleState(state: ConversationState, checked: boolean) {
    setStates((current) => (checked ? [...current, state] : current.filter((value) => value !== state)));
  }

  function applyQuickFilter(id: QuickFilter) {
    if (id === "all") {
      setStates([]);
      setUnreadOnly(false);
      return;
    }
    if (id === "unread") {
      setStates([]);
      setUnreadOnly(true);
      return;
    }
    setUnreadOnly(false);
    setStates([id]);
  }

  const activeQuickFilter: QuickFilter | null = unreadOnly && states.length === 0
    ? "unread"
    : !unreadOnly && states.length === 0
      ? "all"
      : !unreadOnly && states.length === 1 && (states[0] === "ai_active" || states[0] === "human_takeover" || states[0] === "waiting_approval")
        ? states[0]
        : null;

  const rows = React.useMemo(
    () => items.map((item) => (updatedConversation && item.id === updatedConversation.id ? updatedConversation : item)),
    [items, updatedConversation],
  );
  const hasFilters = Boolean(debouncedSearch.trim()) || states.length > 0 || unreadOnly;

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 flex-col gap-2.5 border-b p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-sm">Chats</span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="size-7 text-muted-foreground" aria-label="Filter by status">
                <SlidersHorizontal className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {conversationStateValues.map((state) => (
                <DropdownMenuCheckboxItem
                  key={state}
                  checked={states.includes(state)}
                  onCheckedChange={(checked) => toggleState(state, checked === true)}
                  onSelect={(event) => event.preventDefault()}
                >
                  <span className={cn("mr-2 size-1.5 rounded-full", STATE_DOT_COLORS[state])} />
                  {CONVERSATION_STATE_LABELS[state]}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-8 rounded-lg border-transparent bg-muted/60 pr-7 pl-8 text-xs shadow-none focus-visible:border-ring focus-visible:bg-background"
            placeholder="Search name or phone…"
            aria-label="Search conversations"
            value={search}
            maxLength={120}
            onChange={(event) => setSearch(event.target.value)}
          />
          {search ? (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Clear search"
              className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none]">
          {QUICK_FILTERS.map((filter) => {
            const active = activeQuickFilter === filter.id;
            return (
              <button
                key={filter.id}
                type="button"
                aria-pressed={active}
                onClick={() => applyQuickFilter(filter.id)}
                className={cn(
                  "shrink-0 rounded-full px-2.5 py-1 font-medium text-[11px] transition-colors",
                  active
                    ? "bg-foreground text-background"
                    : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {filter.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {errorMessage ? (
          <div className="px-4 py-8 text-center">
            <p role="alert" className="text-destructive text-xs">
              {errorMessage}
            </p>
            <Button variant="outline" size="sm" className="mt-2 h-7 text-xs" onClick={() => setReloadKey((key) => key + 1)}>
              Retry
            </Button>
          </div>
        ) : isLoading ? (
          <div className="flex flex-col gap-1 p-2" aria-busy="true">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="flex items-center gap-2.5 rounded-lg p-2">
                <div className="size-9 shrink-0 animate-pulse rounded-full bg-muted" />
                <div className="flex flex-1 flex-col gap-1.5">
                  <div className="h-3 w-28 animate-pulse rounded bg-muted" />
                  <div className="h-2.5 w-40 animate-pulse rounded bg-muted/70" />
                </div>
              </div>
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
            <MessageSquare className="size-6 text-muted-foreground/50" />
            <p className="text-muted-foreground text-xs">
              {hasFilters ? "No chats match these filters." : "No conversations yet. Buyer messages appear here."}
            </p>
            {hasFilters ? (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs"
                onClick={() => {
                  setSearch("");
                  setStates([]);
                  setUnreadOnly(false);
                }}
              >
                Clear filters
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col">
            <ul className="divide-y divide-border/50">
              {rows.map((conversation) => (
                <li key={conversation.id}>
                  <ConversationRow
                    conversation={conversation}
                    selected={conversation.id === selectedId}
                    onSelect={() => select(conversation.id)}
                  />
                </li>
              ))}
            </ul>
            {loadMoreError ? (
              <p role="alert" className="px-3 pt-2 text-center text-destructive text-xs">
                {loadMoreError}
              </p>
            ) : null}
            {nextCursor ? (
              <div className="p-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 w-full text-muted-foreground text-xs"
                  onClick={() => void loadMore()}
                  disabled={isLoadingMore}
                >
                  {isLoadingMore ? "Loading…" : loadMoreError ? "Retry" : "Load more"}
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

function ConversationRow({
  conversation,
  selected,
  onSelect,
}: {
  conversation: Conversation;
  selected: boolean;
  onSelect: () => void;
}) {
  const name = buyerDisplayName(conversation);
  const phone = formatPhone(conversation.buyerPhone);
  const unread = conversation.unreadCount > 0;
  const dot = STATE_DOT_COLORS[conversation.state];

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? "true" : undefined}
      title={`${CONVERSATION_STATE_LABELS[conversation.state]}${name !== phone ? ` · ${phone}` : ""}`}
      className={cn(
        "relative flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-muted/50",
        selected && "bg-muted/70 before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-emerald-500",
      )}
    >
      <div className="relative shrink-0">
        <span
          className={cn(
            "flex size-9 items-center justify-center rounded-full font-semibold text-xs",
            selected
              ? "bg-emerald-600 text-white"
              : "bg-emerald-500/12 text-emerald-800 dark:text-emerald-300",
          )}
        >
          {name.slice(0, 2).toUpperCase()}
        </span>
        <span
          className={cn("absolute right-0 bottom-0 size-2.5 rounded-full ring-2 ring-card", dot)}
          aria-label={CONVERSATION_STATE_LABELS[conversation.state]}
        />
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-center justify-between gap-2">
          <span className={cn("truncate text-[13px]", unread ? "font-semibold" : "font-medium")}>{name}</span>
          <span className={cn("shrink-0 text-[11px]", unread ? "font-medium text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")}>
            {relativeTime(conversation.lastMessageAt)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className={cn("truncate text-xs", unread ? "text-foreground/85" : "text-muted-foreground")}>
            {conversation.lastMessagePreview ? (
              <>
                {conversation.lastMessageSender && conversation.lastMessageSender !== "buyer" ? (
                  <span className="font-medium text-foreground/70">
                    {MESSAGE_SENDER_LABELS[conversation.lastMessageSender]}:{" "}
                  </span>
                ) : null}
                {conversation.lastMessagePreview}
              </>
            ) : (
              "No messages yet"
            )}
          </span>
          {unread ? (
            <Badge className="h-[18px] min-w-[18px] shrink-0 justify-center rounded-full bg-emerald-600 px-1 text-[10px] text-white hover:bg-emerald-600">
              <span className="sr-only">Unread messages: </span>
              {conversation.unreadCount}
            </Badge>
          ) : conversation.state === "waiting_approval" ? (
            <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 font-medium text-[10px] text-amber-700 dark:text-amber-300">
              Approve
            </span>
          ) : null}
        </div>
      </div>
    </button>
  );
}
