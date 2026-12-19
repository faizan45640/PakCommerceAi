"use client";

import * as React from "react";
import { RefreshCw, Server } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/dashboard/status-badge";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

interface HealthState {
  reachable: boolean;
  latencyMs: number | null;
}

export function SystemStatus() {
  const [health, setHealth] = React.useState<HealthState | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [tick, setTick] = React.useState(0);

  const refresh = React.useCallback(() => setTick((value) => value + 1), []);

  React.useEffect(() => {
    let ignore = false;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    async function check() {
      setIsLoading(true);
      const startedAt = performance.now();
      try {
        const response = await fetch(`${API_URL}/health`, { signal: controller.signal, cache: "no-store" });
        const body = (await response.json().catch(() => null)) as { status?: string } | null;
        if (!ignore) {
          setHealth({
            reachable: response.ok && body?.status === "ok",
            latencyMs: Math.round(performance.now() - startedAt),
          });
        }
      } catch {
        if (!ignore) setHealth({ reachable: false, latencyMs: null });
      } finally {
        clearTimeout(timeout);
        if (!ignore) setIsLoading(false);
      }
    }

    void check();
    return () => {
      ignore = true;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [tick]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <Server className="size-4 text-muted-foreground" />
          System Status
        </CardTitle>
        <CardAction>
          <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={isLoading} onClick={refresh}>
            <RefreshCw className={isLoading ? "size-3 animate-spin" : "size-3"} />
            Refresh
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between gap-2 border-b pb-3">
          <div className="flex items-center gap-3">
            <Server className="size-4 text-muted-foreground" />
            <span className="font-medium text-sm">API Server</span>
          </div>
          <div className="flex items-center gap-4">
            <span className="text-muted-foreground text-xs">
              {isLoading
                ? "Checking…"
                : health?.reachable && health.latencyMs !== null
                  ? `${health.latencyMs} ms response`
                  : "no response"}
            </span>
            <StatusBadge
              label={isLoading ? "Checking…" : health?.reachable ? "Operational" : "Unreachable"}
              tone={isLoading ? "neutral" : health?.reachable ? "success" : "danger"}
            />
          </div>
        </div>

        <p className="text-muted-foreground text-xs">
          Only the API <code className="font-mono">/health</code> endpoint is checked live. Uptime history and separate
          health checks for the AI engine, database, sync, and notifications aren&apos;t exposed by the API yet.
        </p>
      </CardContent>
    </Card>
  );
}
