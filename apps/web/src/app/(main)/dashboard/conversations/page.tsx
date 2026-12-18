import { StatusBadge } from "@/components/dashboard/status-badge";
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
          <h1 className="font-semibold text-xl tracking-tight">WhatsApp Inbox</h1>
          <StatusBadge label="WhatsApp" tone="success" />
        </div>
        <TabsList className="gap-1">
          <TabsTrigger value="conversations">Inbox</TabsTrigger>
          <TabsTrigger value="settings">Agent Settings</TabsTrigger>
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
