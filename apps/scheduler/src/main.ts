import { writeFileSync } from "node:fs";
import { EXTRACTION_QUEUE } from "@docreview/queue";

// Placeholder until T11. The container healthcheck reads this file's age.
const beat = () => writeFileSync("/tmp/heartbeat", "");

beat();
setInterval(beat, 5_000);
console.log(`scheduler placeholder started, queue: ${EXTRACTION_QUEUE}`);
