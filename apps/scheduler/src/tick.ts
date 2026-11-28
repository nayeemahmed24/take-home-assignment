import { MAX_RUN_MS, overdueVersions, recoverStuck, type Db, type Recovered } from "@docreview/db";

export interface SchedulerDependencies {
  db: Db;
  enqueue: (versionId: string) => Promise<void>;
  /** How long a version may sit queued and due before its job is assumed lost. */
  graceMs?: number;
  maxRunMs?: number;
  enqueueTimeoutMs?: number;
}

export interface TickReport {
  recovered: Recovered[];
  enqueued: string[];
  /** Versions that could not be queued; the next tick tries again. */
  failedToEnqueue: string[];
}

function withTimeout(work: Promise<void>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("enqueue timed out")), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/**
 * One pass over Postgres: take back stuck work, then re-queue whatever is
 * waiting without being picked up. Queuing a job that already exists does
 * nothing, so this is safe to repeat and to run in more than one place.
 */
export async function tick({
  db,
  enqueue,
  graceMs = 30_000,
  maxRunMs = MAX_RUN_MS,
  enqueueTimeoutMs = 5_000,
}: SchedulerDependencies): Promise<TickReport> {
  const recovered = await recoverStuck(db, maxRunMs);
  const requeued = recovered.filter((r) => r.status === "queued").map((r) => r.versionId);
  const due = new Set([...requeued, ...(await overdueVersions(db, graceMs))]);

  const report: TickReport = { recovered, enqueued: [], failedToEnqueue: [] };
  for (const versionId of due) {
    try {
      await withTimeout(enqueue(versionId), enqueueTimeoutMs);
      report.enqueued.push(versionId);
    } catch (error) {
      console.error(`could not enqueue ${versionId}:`, error instanceof Error ? error.message : error);
      report.failedToEnqueue.push(versionId);
      // Redis is probably unavailable; waiting on every version would stall recovery.
      break;
    }
  }
  return report;
}
