import Link from "next/link";
import { Truck } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/dashboard/empty-state";
import { PageHeader } from "@/components/dashboard/page-header";
import { StatusBadge } from "@/components/dashboard/status-badge";

export default function LogisticsAndCourierPage() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Logistics & Courier"
        description="Track shipments, courier performance, and delivery outcomes."
        actions={<StatusBadge label="Not available yet" tone="neutral" />}
      />

      <Card>
        <CardContent className="py-10">
          <EmptyState
            icon={<Truck className="size-5" />}
            title="Courier tracking isn't available yet"
            description="Shipment tracking, courier performance, and COD settlement reporting aren't connected to shipping providers yet. Orders can still be marked as shipped or delivered from the Orders page."
            action={
              <Button asChild size="sm" variant="outline">
                <Link href="/dashboard/orders">Go to Orders</Link>
              </Button>
            }
            className="border-0"
          />
        </CardContent>
      </Card>
    </div>
  );
}
