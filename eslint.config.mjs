import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  globalIgnores(["**/dist/**", "**/.next/**", "**/next-env.d.ts", "**/src/generated/**"]),
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    // core is pure logic: no IO, no database, no queue.
    basePath: "packages/core",
    files: ["src/**/*.ts"],
    ignores: ["src/**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: ["node:*", "fs", "fs/*", "@docreview/db", "@docreview/queue"] },
      ],
    },
  },
);
