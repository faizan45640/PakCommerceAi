import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { AgentSettings } from "./_components/agent-settings";
import { ConversationsSplitView } from "./_components/conversations-split-view";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ConversationsPageProps {
  searchParams: Promise<{ c?: string | string[] }>;
}

export default async function ConversationsPage({ searchParams }: ConversationsPageProps) {
  const { c } = await searchParams;
  const candidate = (Array.isArray(c) ? c[0] : c)?.trim();
  const selectedId = candidate && UUID_PATTERN.test(candidate) ? candidate : undefined;

  return (
    <Tabs defaultValue="conversations" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <h1 className="font-semibold text-xl tracking-tight">Sales Agent</h1>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-0.5 font-medium text-[11px] text-emerald-700 dark:text-emerald-300">
            <span className="size-1.5 rounded-full bg-emerald-500" />
            WhatsApp
          </span>
        </div>
        <TabsList className="h-8 shrink-0 gap-1 bg-muted/60 p-0.5">
          <TabsTrigger value="conversations" className="h-7 px-2.5 text-xs">
            Inbox
          </TabsTrigger>
          <TabsTrigger value="settings" className="h-7 px-2.5 text-xs">
            Settings
          </TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="conversations" className="mt-0 flex flex-col">
        <ConversationsSplitView selectedId={selectedId} />
      </TabsContent>

      <TabsContent value="settings" className="mt-0 flex flex-col gap-4">
        <AgentSettings />
      </TabsContent>
    </Tabs>
  );
}
