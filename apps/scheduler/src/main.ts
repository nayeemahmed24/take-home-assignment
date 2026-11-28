import { writeFileSync } from "node:fs";
import { createDb } from "@docreview/db";
import { createExtractionProducer } from "@docreview/queue";
import { tick } from "./tick.js";

const INTERVAL_MS = 10_000;

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) throw new Error("REDIS_URL is not set");

const db = createDb();
const { enqueue } = createExtractionProducer(redisUrl);

// A plain timer, not a repeatable job in Redis, so a flush cannot remove it.
async function run() {
  try {
    const { recovered, enqueued } = await tick({ db, enqueue });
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
console.log("scheduler started");
void run();
