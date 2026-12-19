"use client";

import { Shield } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/dashboard/empty-state";

export function PrivacySettings() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <Shield className="size-4 text-muted-foreground" />
          Data Privacy & Sharing Settings
        </CardTitle>
      </CardHeader>
      <CardContent>
        <EmptyState
          icon={<Shield className="size-5" />}
          title="Privacy controls aren't available yet"
          description="Customer consent and AI data-sharing preferences aren't stored by the API yet, so there's nothing to configure here. Your data is isolated per workspace with row-level security."
          className="border-0 py-10"
        />
      </CardContent>
    </Card>
  );
}
