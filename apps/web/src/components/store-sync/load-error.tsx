"use client";

import { Button } from "@/components/ui/button";

/**
 * Shown when a list couldn't load. Never fall back to an empty list instead:
 * "You have no rules" is a different (and wrong) answer to "we couldn't check".
 */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <p role="alert" className="text-destructive">
        {message}
      </p>
      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

export function loadErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}
