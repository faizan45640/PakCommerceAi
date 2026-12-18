import { PageHeader } from "@/components/dashboard/page-header";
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
    <div className="flex flex-col gap-4">
      <PageHeader
        title="WhatsApp Inbox"
        description="Manage live buyer chats, review AI replies, and configure your WhatsApp sales agent."
        actions={<StatusBadge label="WhatsApp" tone="success" />}
      />

      <Tabs defaultValue="conversations" className="flex flex-col gap-4">
        <TabsList className="gap-1">
          <TabsTrigger value="conversations">Inbox</TabsTrigger>
          <TabsTrigger value="settings">Agent Settings</TabsTrigger>
        </TabsList>

        <TabsContent value="conversations" className="flex flex-col gap-4">
          <ConversationsSplitView selectedId={selectedId} />
        </TabsContent>

        <TabsContent value="settings" className="flex flex-col gap-4">
          <AgentSettings />
        </TabsContent>
      </Tabs>
    </div>
  );
}
