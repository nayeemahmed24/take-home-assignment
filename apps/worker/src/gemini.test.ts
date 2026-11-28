import { ApiError } from "@google/genai";
import { FIELD_DEFINITIONS } from "@docreview/contracts";
import { describe, expect, it } from "vitest";
import { ExtractionError } from "./errors.js";
import { createGemini, responseSchema, toExtractionError } from "./gemini.js";
import { buildPrompt } from "./prompt.js";

describe("toExtractionError", () => {
  const api = (status: number) => toExtractionError(new ApiError({ status, message: "nope" }));

  it.each([408, 429, 500, 503])("retries after a %i", (status) => {
    expect(api(status).retryable).toBe(true);
  });

  it.each([400, 401, 403, 404])("does not retry after a %i", (status) => {
    expect(api(status).retryable).toBe(false);
    expect(api(status).message).toContain(String(status));
  });

  it("retries a network failure, and keeps an existing error as it is", () => {
    expect(toExtractionError(new TypeError("fetch failed")).retryable).toBe(true);
    const own = new ExtractionError("x", { retryable: false });
    expect(toExtractionError(own)).toBe(own);
  });
});

describe("createGemini", () => {
  it("fails visibly, without retrying, when there is no key", async () => {
    const llm = createGemini({ apiKey: "", model: "m" });
    await expect(
      llm.extract("p", { documentType: "invoice", text: "t" }, new AbortController().signal),
    ).rejects.toMatchObject({ message: "GEMINI_API_KEY is not set", retryable: false });
  });
});

describe("what the model is asked", () => {
  it("names every field of the type, and no other", () => {
    for (const type of ["invoice", "lease", "market_report"] as const) {
      const names = FIELD_DEFINITIONS[type].map((d) => d.field);
      const prompt = buildPrompt({ documentType: type, text: "THE TEXT" });

      expect(responseSchema(type).properties.fields.items.properties.field.enum).toEqual(names);
      for (const name of names) expect(prompt).toContain(`- ${name}:`);
      expect(prompt).toContain("<document>\nTHE TEXT\n</document>");
    }
  });
});
