import { Queue, Worker } from "bullmq";

export const EXTRACTION_QUEUE = "extraction";

/** The job carries only the id. Everything else is read from Postgres. */
export interface ExtractionJob {
  versionId: string;
}

export interface ExtractionProducer {
  /** Asks a worker to process a version. Adding a waiting job again does nothing. */
  enqueue(versionId: string): Promise<void>;
  close(): Promise<void>;
}

export function createExtractionProducer(redisUrl: string): ExtractionProducer {
  const queue = new Queue<ExtractionJob>(EXTRACTION_QUEUE, {
    // Fail instead of piling up commands in memory while Redis is down.
    connection: { url: redisUrl, enableOfflineQueue: false },
    // Postgres owns retries and history, so finished jobs are removed. This
    // also lets the same version id be queued again later.
    defaultJobOptions: { attempts: 1, removeOnComplete: true, removeOnFail: true },
  });
  // Without a listener a connection error would crash the process.
  queue.on("error", (error) => console.error(`queue: ${error.message}`));

  return {
    async enqueue(versionId) {
      await queue.add("extract", { versionId }, { jobId: versionId });
    },
    close: () => queue.close(),
  };
}

/** Runs `handle` for each queued version id. */
export function createExtractionWorker(
  redisUrl: string,
  handle: (versionId: string) => Promise<unknown>,
  concurrency = 3,
): { close(): Promise<void> } {
  const worker = new Worker<ExtractionJob>(
    EXTRACTION_QUEUE,
    async (job) => {
      await handle(job.data.versionId);
    },
    // A worker must keep waiting for Redis rather than give up on a command.
    { connection: { url: redisUrl, maxRetriesPerRequest: null }, concurrency },
  );
  worker.on("error", (error) => console.error(`queue: ${error.message}`));
  worker.on("failed", (job, error) => console.error(`job ${job?.id} failed: ${error.message}`));

  return { close: () => worker.close() };
}
