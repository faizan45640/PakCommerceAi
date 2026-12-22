import type { AppSupabaseClient } from "@pakcommerce/integrations/supabase";
import { ZodError } from "zod";

import { ingestInboundMessage } from "../conversations/ingest.js";
import { createApiSupabaseAdminClient } from "../lib/supabase.js";
import { onInboundStored } from "../sales-agent/pipeline.js";
import { loadSalesAgentSettings } from "../sales-agent/settings-service.js";
import type { DeliveryStatus, ParsedInbound, StatusUpdate } from "./provider.js";

/** Provider-neutral inbound handling shared by every WhatsApp webhook. */

const RANK = { queued: 0, sent: 1, delivered: 2, read: 3 } as const;

/** Current statuses a new `target` may overwrite: read/delivered are never downgraded. */
export function statusesThatMayMoveTo(target: DeliveryStatus): Array<keyof typeof RANK> {
  if (target === "failed") return ["queued", "sent"];
  return (Object.keys(RANK) as Array<keyof typeof RANK>).filter((s) => RANK[s] < RANK[target]);
}

/** Throws on a database error so the webhook answers 500 and Meta redelivers (updates are idempotent). */
export async function applyStatus(db: AppSupabaseClient, update: StatusUpdate): Promise<void> {
  // Unknown ids match no row, which is the intended "ignore".
  const { error } = await db
    .from("messages")
    .update({ status: update.status })
    .eq("provider_message_id", update.providerMessageId)
    .eq("direction", "outbound")
    .in("status", statusesThatMayMoveTo(update.status));
  if (error) throw new Error(error.message, { cause: error });
}

/**
 * Invalid input (schema violations, data/integrity SQL classes 22 and 23) will
 * never succeed on redelivery; anything else (network, database down) might.
 */
function isPermanent(error: unknown): boolean {
  if (error instanceof ZodError) return true;
  const code = (error as { cause?: { code?: unknown } })?.cause?.code;
  return typeof code === "string" && (code.startsWith("22") || code.startsWith("23"));
}

/**
 * Ingests every message and applies every status. Permanent failures are
 * logged (safe reason only) and skipped; if any failure is transient this
 * throws after processing the rest, so the webhook answers 500 and Meta
 * redelivers. Redelivery is safe: ingest dedupes by wamid.
 */
export async function processInbound(
  parsed: ParsedInbound,
  workspaceId: string,
  db: AppSupabaseClient = createApiSupabaseAdminClient(),
): Promise<void> {
  let transient: unknown = null;

  const run = async (label: string, work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      if (isPermanent(error)) {
        if (error instanceof ZodError) {
          const paths = error.issues.map((issue) => `${issue.path.join(".") || "(root)"}:${issue.code}`).join(", ");
          const mediaUrlHint =
            parsed.messages[0]?.media[0]?.url
              ? (() => {
                  try {
                    const u = new URL(parsed.messages[0]!.media[0]!.url);
                    return ` url=${u.protocol}//${u.host}`;
                  } catch {
                    return ` url=unparseable(len=${parsed.messages[0]!.media[0]!.url.length})`;
                  }
                })()
              : "";
          console.error(`whatsapp ${label} skipped: invalid ZodError [${paths}]${mediaUrlHint}`);
        } else {
          console.error(`whatsapp ${label} skipped: invalid`, error instanceof Error ? error.name : "error");
        }
      } else {
        console.error(`whatsapp ${label} failed: will retry`, error instanceof Error ? error.name : "error");
        transient = error;
      }
    }
  };

  // Read once per webhook; the seller's setting only matters for new/reopened threads.
  const { aiEnabled } =
    parsed.messages.length > 0 ? await loadSalesAgentSettings(workspaceId, db) : { aiEnabled: false };

  for (const message of parsed.messages) {
    await run("inbound ingest", async () => {
      const result = await ingestInboundMessage(
        {
          workspaceId,
          from: message.from,
          profileName: message.profileName,
          messageSid: message.providerMessageId,
          body: message.body,
          media: message.media,
          aiEnabled,
        },
        db,
      );
      // After the message is stored; the turn runs in the background.
      onInboundStored(result, workspaceId);
    });
  }
  for (const status of parsed.statuses) {
    await run("status update", () => applyStatus(db, status));
  }

  if (transient) throw transient;
}
