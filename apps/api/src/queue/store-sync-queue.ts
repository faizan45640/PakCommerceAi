import { randomUUID } from "node:crypto";

import { Queue, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";

import { syncStoreProductsByService } from "../stores/store-service.js";
import type { ProductEditPatch } from "../stores/outbound-sync.js";

export const STORE_SYNC_QUEUE_NAME = "store-sync";

export interface StoreSyncJobInput {
  storeId: string;
  workspaceId: string;
  sellerId: string;
  triggeredBy: "manual" | "oauth" | "webhook";
}

export interface PushStockJobInput {
  workspaceId: string;
  variantIds: string[];
  storeIds?: string[];
  excludeStoreIds?: string[];
  triggeredBy: "manual" | "order" | "adjustment" | "webhook";
}

export interface PushProductEditJobInput {
  workspaceId: string;
  productId: string;
  patch: ProductEditPatch;
  excludeStoreIds?: string[];
  triggeredBy: "manual" | "webhook";
}

export type StoreSyncJobData =
  | ({ kind: "sync-products" } & StoreSyncJobInput)
  | ({ kind: "push-stock" } & PushStockJobInput)
  | ({ kind: "push-product-edits" } & PushProductEditJobInput);

export interface EnqueueStoreSyncResult {
  queued: boolean;
  jobId: string | null;
}

let queueConnection: Redis | null = null;
let workerConnection: Redis | null = null;
let storeSyncQueue: Queue<StoreSyncJobData> | null = null;
let storeSyncWorker: Worker<StoreSyncJobData> | null = null;
let lastQueueError: string | null = null;

function createRedisConnection(redisUrl: string): Redis {
  const isTls = redisUrl.startsWith("rediss://");
  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    ...(isTls ? { tls: {} } : {}),
  });
  client.on("error", (err) => {
    lastQueueError = err.message;
    console.error("[redis] connection error:", err.message);
  });
  client.on("ready", () => {
    lastQueueError = null;
  });
  return client;
}

export function isQueueConfigured(): boolean {
  return Boolean(process.env.REDIS_URL?.trim());
}

function getOrCreateQueue(): Queue<StoreSyncJobData> | null {
  const redisUrl = process.env.REDIS_URL?.trim();
  if (!redisUrl) return null;

  if (!storeSyncQueue) {
    queueConnection = createRedisConnection(redisUrl);
    storeSyncQueue = new Queue<StoreSyncJobData>(STORE_SYNC_QUEUE_NAME, {
      // BullMQ expects its own ioredis instance; cast avoids minor duplicate-type mismatch.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      connection: queueConnection as any,
      defaultJobOptions: {
        // RSK-01: retry transient rate limits / outages with exponential backoff.
        attempts: 3,
        backoff: { type: "exponential", delay: 3_000 },
        removeOnComplete: { age: 3_600, count: 100 },
        removeOnFail: { age: 86_400, count: 100 },
      },
    });
  }
  return storeSyncQueue;
}

/**
 * Starts the BullMQ worker for background store sync jobs (INT-11 / RSK-01).
 * Safely no-ops when `REDIS_URL` is not configured.
 */
export function startStoreSyncWorker(): void {
  const redisUrl = process.env.REDIS_URL?.trim();
  if (!redisUrl || storeSyncWorker) return;

  workerConnection = createRedisConnection(redisUrl);
  storeSyncWorker = new Worker<StoreSyncJobData>(
    STORE_SYNC_QUEUE_NAME,
    async (job: Job<StoreSyncJobData>) => {
      const data = job.data;
      console.log(
        `[bullmq:${STORE_SYNC_QUEUE_NAME}] processing job ${job.id} (${data.kind})`,
      );

      if (data.kind === "sync-products") {
        const summary = await syncStoreProductsByService(
          data.storeId,
          data.workspaceId,
          data.sellerId,
        );
        return {
          status: summary.log.status,
          fetchedCount: summary.log.fetchedCount,
          createdCount: summary.log.createdCount,
          updatedCount: summary.log.updatedCount,
        };
      }

      if (data.kind === "push-stock") {
        const { pushStockToStores } = await import("../stores/outbound-sync.js");
        const result = await pushStockToStores({
          workspaceId: data.workspaceId,
          variantIds: data.variantIds,
          ...(data.storeIds ? { storeIds: data.storeIds } : {}),
          ...(data.excludeStoreIds ? { excludeStoreIds: data.excludeStoreIds } : {}),
        });
        if (result.failed > 0) {
          if (result.failedStoreIds.length > 0) {
            await job.updateData({
              ...data,
              storeIds: result.failedStoreIds,
            });
          }
          throw new Error(`Outbound stock push failed for ${result.failed} link(s).`);
        }
        return result;
      }

      const { pushProductEditsToStores } = await import("../stores/outbound-sync.js");
      const result = await pushProductEditsToStores({
        workspaceId: data.workspaceId,
        productId: data.productId,
        patch: data.patch,
        ...(data.excludeStoreIds ? { excludeStoreIds: data.excludeStoreIds } : {}),
      });
      if (result.failed > 0) {
        throw new Error(`Outbound product edit push failed for ${result.failed} store(s).`);
      }
      return result;
    },
    {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      connection: workerConnection as any,
      concurrency: 1,
    },
  );

  storeSyncWorker.on("failed", (job, err) => {
    console.error(
      `[bullmq:${STORE_SYNC_QUEUE_NAME}] job ${job?.id ?? "?"} failed (attempt ${job?.attemptsMade ?? 0}):`,
      err.message,
    );
  });

  console.log(`[bullmq:${STORE_SYNC_QUEUE_NAME}] worker started`);
}

/**
 * Enqueues a product import with deduplication by store while a run is active.
 * Completed/failed jobs are cleared so a manual re-run is accepted.
 * Returns `{ queued: false }` when `REDIS_URL` is unset so callers can run inline.
 */
export async function enqueueStoreSync(input: StoreSyncJobInput): Promise<EnqueueStoreSyncResult> {
  const queue = getOrCreateQueue();
  if (!queue) return { queued: false, jobId: null };

  const jobId = `sync-${input.storeId}`;
  const existing = await queue.getJob(jobId);
  if (existing) {
    const state = await existing.getState();
    if (state === "completed" || state === "failed") {
      await existing.remove().catch(() => undefined);
    } else {
      return { queued: true, jobId };
    }
  }

  const job = await queue.add(
    "sync-products",
    { kind: "sync-products", ...input },
    { jobId },
  );
  return { queued: true, jobId: job.id ?? jobId };
}

export async function enqueuePushStockJob(input: PushStockJobInput): Promise<EnqueueStoreSyncResult> {
  const queue = getOrCreateQueue();
  if (!queue) return { queued: false, jobId: null };
  const excludeKey =
    input.excludeStoreIds && input.excludeStoreIds.length > 0
      ? `-ex-${[...input.excludeStoreIds].sort().join(",")}`
      : "";
  const deterministic = input.variantIds.length === 1;
  let jobId = deterministic
    ? `push-stock-${input.workspaceId}-${input.variantIds[0]}${excludeKey}`
    : `push-stock-${randomUUID()}`;

  if (deterministic) {
    const existing = await queue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (state === "completed" || state === "failed") {
        await existing.remove().catch(() => undefined);
      } else if (state === "active") {
        // An active job may have already read the previous stock quantity;
        // queue a follow-up job so the newer stock change is never dropped.
        jobId = `push-stock-${randomUUID()}`;
      } else {
        // Waiting/delayed job will read latest stock at execution time.
        return { queued: true, jobId };
      }
    }
  }

  const job = await queue.add("push-stock", { kind: "push-stock", ...input }, { jobId });
  return { queued: true, jobId: job.id ?? jobId };
}

export async function enqueueProductEditJob(
  input: PushProductEditJobInput,
): Promise<EnqueueStoreSyncResult> {
  const queue = getOrCreateQueue();
  if (!queue) return { queued: false, jobId: null };
  const jobId = `push-product-edits-${randomUUID()}`;
  const job = await queue.add(
    "push-product-edits",
    { kind: "push-product-edits", ...input },
    { jobId },
  );
  return { queued: true, jobId: job.id ?? jobId };
}

export function getQueueStatus(): {
  backend: "bullmq";
  configured: boolean;
  status: "connected" | "disabled" | "degraded";
  error: string | null;
} {
  if (!isQueueConfigured()) {
    return { backend: "bullmq", configured: false, status: "disabled", error: null };
  }
  const ready = queueConnection?.status === "ready" || workerConnection?.status === "ready";
  return {
    backend: "bullmq",
    configured: true,
    status: ready ? "connected" : "degraded",
    error: ready ? null : lastQueueError,
  };
}

export async function closeStoreSyncQueue(): Promise<void> {
  await Promise.allSettled([
    storeSyncWorker?.close(),
    storeSyncQueue?.close(),
    workerConnection?.quit(),
    queueConnection?.quit(),
  ]);
  storeSyncWorker = null;
  storeSyncQueue = null;
  workerConnection = null;
  queueConnection = null;
}
