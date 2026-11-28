/** Test support only. Not used by the running apps. */
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const server =
  process.env.TEST_DATABASE_SERVER ?? "postgresql://docreview:docreview@127.0.0.1:55432";

/** Each test suite has its own database, so suites cannot disturb each other. */
export const testDatabaseUrl = (suite: string) => `${server}/docreview_test_${suite}`;

/** Creates the database if needed and applies the real migrations to it. */
export function prepareTestDatabase(suite: string) {
  execSync("pnpm exec prisma migrate deploy", {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: { ...process.env, DATABASE_URL: testDatabaseUrl(suite) },
    stdio: "pipe",
  });
}
