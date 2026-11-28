import { ApiError, GoogleGenAI } from "@google/genai";
import { FIELD_DEFINITIONS, type DocumentType } from "@docreview/contracts";
import { ExtractionError } from "./errors.js";
import type { Llm } from "./llm.js";

const nullableString = { type: ["string", "null"] };

/** The response shape the API must produce, limited to this type's field names. */
export function responseSchema(documentType: DocumentType) {
  return {
    type: "object",
    properties: {
      fields: {
        type: "array",
        items: {
          type: "object",
          properties: {
            field: { type: "string", enum: FIELD_DEFINITIONS[documentType].map((d) => d.field) },
            value: nullableString,
            quote: nullableString,
            reason: nullableString,
          },
          required: ["field", "value", "quote", "reason"],
        },
      },
    },
    required: ["fields"],
  };
}

/** Rate limits, timeouts and server errors may pass; a bad request or key will not. */
export function toExtractionError(error: unknown): ExtractionError {
  if (error instanceof ExtractionError) return error;
  if (error instanceof ApiError) {
    const retryable = error.status === 408 || error.status === 429 || error.status >= 500;
    return new ExtractionError(
      `Gemini returned ${error.status}: ${error.message.slice(0, 300)}`,
      { retryable },
    );
  }
  const detail = error instanceof Error ? error.message : String(error);
  return new ExtractionError(`Could not reach Gemini: ${detail.slice(0, 300)}`, {
    retryable: true,
  });
}

export function createGemini({ apiKey, model }: { apiKey?: string; model: string }): Llm {
  // Retries are counted in Postgres, so the SDK must not add its own.
  const client = apiKey
    ? new GoogleGenAI({ apiKey, httpOptions: { retryOptions: { attempts: 1 } } })
    : null;

  return {
    model,
    async extract(prompt, { documentType }, signal) {
      // A missing key fails the document visibly instead of stopping the worker.
      if (!client) {
        throw new ExtractionError("GEMINI_API_KEY is not set", { retryable: false });
      }
      try {
        const response = await client.models.generateContent({
          model,
          contents: prompt,
          config: {
            responseMimeType: "application/json",
            responseJsonSchema: responseSchema(documentType),
            abortSignal: signal,
          },
        });
        if (!response.text) {
          throw new ExtractionError("Gemini returned an empty response", { retryable: true });
        }
        return response.text;
      } catch (error) {
        throw toExtractionError(error);
      }
    },
  };
}
