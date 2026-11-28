import { writeFileSync } from "node:fs";
import { createDb } from "@docreview/db";
import { createExtractionWorker } from "@docreview/queue";
import { Redis } from "ioredis";
import { createGemini } from "./gemini.js";
import { processVersion } from "./process.js";

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) throw new Error("REDIS_URL is not set");
const redis = new Redis(redisUrl, { maxRetriesPerRequest: null });

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  console.error("FATAL: GEMINI_API_KEY is not set. The worker cannot extract documents without it.");
  console.error("Set GEMINI_API_KEY in your .env file and restart.");
  process.exit(1);
}

const db = createDb();
const llm = createGemini({
  apiKey,
  model: process.env.LLM_MODEL || "gemini-3.8-flash",
});

createExtractionWorker(redisUrl, async (versionId) => {
  const outcome = await processVersion({ db, redis, llm }, versionId);
  console.log(`version ${versionId}: ${outcome}`);
});

// The container healthcheck reads this file's age.
const beat = () => writeFileSync("/tmp/heartbeat", "");
beat();
setInterval(beat, 5_000);
console.log(`worker started, model: ${llm.model}`);
