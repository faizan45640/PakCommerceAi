import { OrdersPageClient } from "./_components/orders-page-client";

interface OrdersPageProps {
  searchParams: Promise<{ customerId?: string | string[] }>;
}

export default async function OrdersPage({ searchParams }: OrdersPageProps) {
  const { customerId: customerIdParam } = await searchParams;
  const customerId = (Array.isArray(customerIdParam) ? customerIdParam[0] : customerIdParam)?.trim() || undefined;

  return <OrdersPageClient customerId={customerId} />;
}
