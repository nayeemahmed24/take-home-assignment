import { createDb } from "@docreview/db";
import { createExtractionProducer } from "@docreview/queue";
import { createApp } from "./app.js";

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) throw new Error("REDIS_URL is not set");

const port = Number(process.env.PORT ?? 3001);
const app = createApp({ db: createDb(), enqueue: createExtractionProducer(redisUrl).enqueue });

app.listen(port, (error) => {
  if (error) throw error;
  console.log(`api listening on ${port}`);
});
