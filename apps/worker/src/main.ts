import { writeFileSync } from "node:fs";
import { EXTRACTION_QUEUE } from "@docreview/queue";

// Placeholder until T9. The container healthcheck reads this file's age.
const beat = () => writeFileSync("/tmp/heartbeat", "");

beat();
setInterval(beat, 5_000);
console.log(`worker placeholder started, queue: ${EXTRACTION_QUEUE}`);
