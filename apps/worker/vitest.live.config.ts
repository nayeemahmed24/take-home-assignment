import { existsSync } from "node:fs";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";

// Calls the real Gemini API: costs money, and needs GEMINI_API_KEY and the test database.
const envFile = fileURLToPath(new URL("../../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  test: {
    include: ["test/**/*.live.test.ts"],
    globalSetup: "test/global-setup.ts",
    testTimeout: 300_000,
    // One request at a time, to stay inside rate limits.
    fileParallelism: false,
  },
});
