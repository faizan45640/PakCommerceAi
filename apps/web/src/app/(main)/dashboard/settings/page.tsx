import { redirect } from "next/navigation";

import { PageHeader } from "@/components/dashboard/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { AccountKpiCards } from "./_components/account-kpi-cards";
import { AccountProfile } from "./_components/account-profile";
import { LanguageToggle } from "./_components/language-toggle";
import { NotificationCenter } from "./_components/notification-center";
import { PrivacySettings } from "./_components/privacy-settings";
import { QuickActions } from "./_components/quick-actions";
import { SystemStatus } from "./_components/system-status";

type SettingsPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function SettingsPage({ searchParams }: SettingsPageProps) {
  // Store connections moved to Store Sync. A Shopify/WooCommerce approval that
  // started before the move still lands here: forward it with its result.
  const params = await searchParams;
  if (params.shopify || params.woocommerce) {
    const forward = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (typeof value === "string") forward.set(key, value);
    }
    redirect(`/dashboard/store-sync?${forward.toString()}`);
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Settings"
        description="Manage notifications, language preferences, privacy and your account. Stores are on the Store Sync page."
      />

      <AccountKpiCards />

      <Tabs defaultValue="notifications" className="flex flex-col gap-4">
        <TabsList className="gap-1">
          <TabsTrigger value="notifications">Notifications</TabsTrigger>
          <TabsTrigger value="language">Language</TabsTrigger>
          <TabsTrigger value="privacy">Privacy</TabsTrigger>
          <TabsTrigger value="account">Account</TabsTrigger>
          <TabsTrigger value="system">System</TabsTrigger>
        </TabsList>

        <TabsContent value="notifications" className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-4">
            <NotificationCenter />
          </div>
        </TabsContent>

        <TabsContent value="language" className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <div className="xl:col-span-6">
              <LanguageToggle />
            </div>
            <div className="xl:col-span-6">
              <QuickActions />
            </div>
          </div>
        </TabsContent>

        <TabsContent value="privacy" className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-4">
            <PrivacySettings />
          </div>
        </TabsContent>

        <TabsContent value="account" className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <div className="xl:col-span-6">
              <AccountProfile />
            </div>
            <div className="xl:col-span-6">
              <QuickActions />
            </div>
          </div>
        </TabsContent>

        <TabsContent value="system" className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-4">
            <SystemStatus />
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
