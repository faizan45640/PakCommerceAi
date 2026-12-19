"use client";

import { Users } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/dashboard/empty-state";

export function PartnerAccessLog() {
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <Users className="size-4 text-muted-foreground" />
          Partner Access Log
        </CardTitle>
      </CardHeader>
      <CardContent>
        <EmptyState
          title="Partner access logging isn't available yet"
          description="There is no partner access audit trail in the API yet."
          className="border-0 py-10"
        />
      </CardContent>
    </Card>
  );
}
