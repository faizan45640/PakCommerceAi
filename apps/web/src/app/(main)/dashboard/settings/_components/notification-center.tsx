"use client";

import { Bell } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/dashboard/empty-state";

export function NotificationCenter() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <Bell className="size-4 text-muted-foreground" />
          Notification Center
        </CardTitle>
      </CardHeader>
      <CardContent>
        <EmptyState
          icon={<Bell className="size-5" />}
          title="In-app notifications aren't available yet"
          description="Low stock alerts, sync failures, and handoff notifications aren't stored by the API yet, so there are no notifications to show."
          className="border-0 py-10"
        />
      </CardContent>
    </Card>
  );
}
