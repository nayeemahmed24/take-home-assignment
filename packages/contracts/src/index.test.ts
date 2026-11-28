import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DOCUMENT_TYPES,
  FIELD_DEFINITIONS,
  FIELD_VALUE_SCHEMAS,
  extractedValueSchema,
  extractionOutputSchema,
  reviewRequestSchema,
  uploadDocumentSchema,
  type FieldType,
} from "./index.js";

const expectedFields: unknown = JSON.parse(
  readFileSync(new URL("../../../fixtures/expected-fields.json", import.meta.url), "utf8"),
);

describe("field definitions", () => {
  it("equal the fixtures, in the same order", () => {
    expect(FIELD_DEFINITIONS).toEqual(expectedFields);
  });

  it("cover every document type", () => {
    expect(Object.keys(FIELD_DEFINITIONS).sort()).toEqual([...DOCUMENT_TYPES].sort());
  });
});

describe("canonical field values", () => {
  const cases: [FieldType, string[], string[]][] = [
    ["string", ["Dana Okafor", "Q3 2025"], ["", " padded "]],
    ["date", ["2025-09-14", "2024-02-29"], ["2025-02-29", "09/14/2025", "March 1, 2025"]],
    ["money", ["5230.29", "1985", "-10.5"], ["$5230.29", "5,230.29", ""]],
    ["number", ["24"], ["twenty-four", "24 months"]],
    ["percent", ["4.2", "-0.5"], ["4.2%", "four"]],
  ];

  it.each(cases)("%s accepts canonical values only", (type, good, bad) => {
    for (const value of good) {
      expect(FIELD_VALUE_SCHEMAS[type].safeParse(value).success, value).toBe(true);
    }
    for (const value of bad) {
      expect(FIELD_VALUE_SCHEMAS[type].safeParse(value).success, value).toBe(false);
    }
  });
});

describe("review request", () => {
  const accepts = (body: unknown) => reviewRequestSchema.safeParse(body).success;

  it("accepts an approval and a correction, with or without a note", () => {
    expect(accepts({ action: "approve" })).toBe(true);
    expect(accepts({ action: "correct", value: "24", note: "typo" })).toBe(true);
  });

  it("rejects a correction without a value", () => {
    expect(accepts({ action: "correct" })).toBe(false);
    expect(accepts({ action: "correct", value: "   " })).toBe(false);
  });

  it("rejects an approval that carries a value, so nothing is silently dropped", () => {
    expect(accepts({ action: "approve", value: "24" })).toBe(false);
  });

  it("rejects unknown actions", () => {
    expect(accepts({ action: "reject" })).toBe(false);
  });
});

describe("upload fields", () => {
  it("requires a known document type", () => {
    expect(uploadDocumentSchema.safeParse({ type: "invoice" }).success).toBe(true);
    expect(uploadDocumentSchema.safeParse({ type: "receipt" }).success).toBe(false);
    expect(uploadDocumentSchema.safeParse({}).success).toBe(false);
  });
});

describe("extracted value", () => {
  const base = {
    id: "v1",
    field: "total_amount",
    fieldType: "money",
    effectiveValue: null,
    reviewState: "pending",
    reviews: [],
    previous: null,
  };
  const accepts = (parts: object) => extractedValueSchema.safeParse({ ...base, ...parts }).success;

  it("is a value with evidence, or a gap with a reason", () => {
    expect(accepts({ value: "10", evidence: "Total: $10", gapReason: null })).toBe(true);
    expect(accepts({ value: null, evidence: null, gapReason: "Not found" })).toBe(true);
  });

  it("is never a value without evidence, or a silent gap", () => {
    expect(accepts({ value: "10", evidence: null, gapReason: null })).toBe(false);
    expect(accepts({ value: null, evidence: null, gapReason: null })).toBe(false);
  });
});

describe("model output", () => {
  it("rejects a response that does not have the expected shape", () => {
    expect(extractionOutputSchema.safeParse({ fields: [{ field: "x" }] }).success).toBe(false);
    expect(extractionOutputSchema.safeParse("not json").success).toBe(false);
  });
});
