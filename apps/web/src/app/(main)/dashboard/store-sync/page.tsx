import { StoreSyncWorkspace } from "./_components/store-sync-workspace";
import { isStoreSyncTab } from "./_components/store-sync-tabs";

type StoreSyncPageProps = {
  searchParams: Promise<{ tab?: string | string[] }>;
};

export default async function StoreSyncPage({ searchParams }: StoreSyncPageProps) {
  const { tab } = await searchParams;
  return <StoreSyncWorkspace initialTab={isStoreSyncTab(tab) ? tab : "stores"} />;
}
