import { createDb } from "@docreview/db";
import { createExtractionProducer } from "@docreview/queue";
import { Redis } from "ioredis";
import { createApp } from "./app.js";

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) throw new Error("REDIS_URL is not set");

const port = Number(process.env.PORT ?? 3001);
const redis = new Redis(redisUrl, { maxRetriesPerRequest: null });
const app = createApp({ db: createDb(), redis, enqueue: createExtractionProducer(redisUrl).enqueue });

app.listen(port, () => {
  console.log(`api listening on ${port}`);
});
