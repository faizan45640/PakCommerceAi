import { Store } from "lucide-react";
import { siShopify, siWoo } from "simple-icons";
import type { StoreProvider } from "@pakcommerce/shared";

import { SimpleIcon } from "@/components/simple-icon";
import { cn } from "@/lib/utils";

export const PROVIDER_LABELS: Record<StoreProvider, string> = {
  shopify: "Shopify",
  woocommerce: "WooCommerce",
  mock: "Demo Store",
};

export function ProviderIcon({ provider, className }: { provider: StoreProvider; className?: string }) {
  if (provider === "shopify") {
    return <SimpleIcon icon={siShopify} className={cn("size-4 text-emerald-600 dark:text-emerald-400", className)} />;
  }
  if (provider === "woocommerce") {
    return <SimpleIcon icon={siWoo} className={cn("size-4 text-violet-600 dark:text-violet-400", className)} />;
  }
  return <Store className={cn("size-4 text-sky-600", className)} />;
}
