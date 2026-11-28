import { writeFileSync } from "node:fs";
import { createDb } from "@docreview/db";
import { createExtractionWorker } from "@docreview/queue";
import { createGemini } from "./gemini.js";
import { processVersion } from "./process.js";

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) throw new Error("REDIS_URL is not set");

const db = createDb();
const llm = createGemini({
  apiKey: process.env.GEMINI_API_KEY,
  model: process.env.LLM_MODEL || "gemini-3.8-flash",
});

createExtractionWorker(redisUrl, async (versionId) => {
  const outcome = await processVersion({ db, llm }, versionId);
  console.log(`version ${versionId}: ${outcome}`);
});

// The container healthcheck reads this file's age.
const beat = () => writeFileSync("/tmp/heartbeat", "");
beat();
setInterval(beat, 5_000);
console.log(`worker started, model: ${llm.model}`);
