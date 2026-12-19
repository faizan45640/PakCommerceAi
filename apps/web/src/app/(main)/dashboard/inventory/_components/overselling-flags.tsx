"use client";

import { AlertCircle } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/dashboard/empty-state";

export function OversellingFlags() {
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <AlertCircle className="size-4 text-muted-foreground" />
          Overselling Flags
        </CardTitle>
      </CardHeader>
      <CardContent>
        <EmptyState
          title="Overselling detection isn't available yet"
          description="Reserved-stock conflicts aren't tracked by the inventory API yet, so there are no alerts to show."
          className="border-0 py-10"
        />
      </CardContent>
    </Card>
  );
}
