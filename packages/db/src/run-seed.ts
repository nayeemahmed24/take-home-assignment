import { fileURLToPath } from "node:url";
import { createDb } from "./client.js";
import { seed } from "./seed.js";

const fixturesDir =
  process.env.FIXTURES_DIR ?? fileURLToPath(new URL("../../../fixtures", import.meta.url));

const db = createDb();
try {
  const { created } = await seed(db, fixturesDir);
  console.log(`seed: ${created} document version(s) created`);
} finally {
  await db.$disconnect();
}
