import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DOCUMENT_TYPES } from "./index.js";

const expectedFields: Record<string, unknown> = JSON.parse(
  readFileSync(new URL("../../../fixtures/expected-fields.json", import.meta.url), "utf8"),
);

describe("DOCUMENT_TYPES", () => {
  it("matches the document types in the fixtures", () => {
    expect([...DOCUMENT_TYPES].sort()).toEqual(Object.keys(expectedFields).sort());
  });
});
