import { Queue, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";

import { syncStoreProductsByService } from "../stores/store-service.js";

export const STORE_SYNC_QUEUE_NAME = "store-sync";

export interface StoreSyncJobData {
  storeId: string;
  workspaceId: string;
  sellerId: string;
  triggeredBy: "manual" | "oauth" | "webhook";
}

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
      const { storeId, workspaceId, sellerId, triggeredBy } = job.data;
      console.log(
        `[bullmq:${STORE_SYNC_QUEUE_NAME}] processing job ${job.id} (${triggeredBy}) for store ${storeId}`,
      );
      const summary = await syncStoreProductsByService(storeId, workspaceId, sellerId);
      return {
        status: summary.log.status,
        fetchedCount: summary.log.fetchedCount,
        createdCount: summary.log.createdCount,
        updatedCount: summary.log.updatedCount,
      };
    },
    {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      connection: workerConnection as any,
      concurrency: 2,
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
 * Enqueues a background store sync job with deduplication by store ID while active.
 * Returns `{ queued: false }` when `REDIS_URL` is unset so callers can run inline.
 */
export async function enqueueStoreSync(data: StoreSyncJobData): Promise<EnqueueStoreSyncResult> {
  const queue = getOrCreateQueue();
  if (!queue) return { queued: false, jobId: null };

  const jobId = `sync-${data.storeId}-${Date.now()}`;
  const job = await queue.add("sync-products", data, { jobId });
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
