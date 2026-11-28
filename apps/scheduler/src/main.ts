import { writeFileSync } from "node:fs";
import { createDb } from "@docreview/db";
import { createExtractionProducer } from "@docreview/queue";
import { tick } from "./tick.js";

const INTERVAL_MS = Number(process.env.SCHEDULER_INTERVAL_MS) || 60_000;
const MAX_RUN_MS = Number(process.env.MAX_EXTRACTION_RUN_MS) || 5 * 60_000;

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) throw new Error("REDIS_URL is not set");

const db = createDb();
const { enqueue } = createExtractionProducer(redisUrl);

// A plain timer, not a repeatable job in Redis, so a flush cannot remove it.
async function run() {
  try {
    const { recovered, enqueued } = await tick({ db, enqueue, maxRunMs: MAX_RUN_MS });
    for (const { versionId, status } of recovered) console.log(`recovered ${versionId}: ${status}`);
    if (enqueued.length > 0) console.log(`queued ${enqueued.length} waiting version(s)`);
  } catch (error) {
    console.error("scheduler pass failed:", error);
  }
  // The healthcheck reads this file's age, so a hung pass shows as unhealthy.
  writeFileSync("/tmp/heartbeat", "");
  setTimeout(run, INTERVAL_MS);
}

writeFileSync("/tmp/heartbeat", "");
console.log(`scheduler started (interval=${INTERVAL_MS}ms, maxRun=${MAX_RUN_MS}ms)`);
void run();
