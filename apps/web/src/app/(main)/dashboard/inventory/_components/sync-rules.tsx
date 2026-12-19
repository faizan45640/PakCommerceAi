"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/dashboard/empty-state";

export function SyncRules() {
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="text-sm">Selective Sync Rules</CardTitle>
      </CardHeader>
      <CardContent>
        <EmptyState
          title="Selective sync rules aren't supported yet"
          description="Connected stores sync their full catalog. Per-store product rules aren't available yet."
          className="border-0 py-10"
        />
      </CardContent>
    </Card>
  );
}
