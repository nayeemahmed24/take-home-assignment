import { extractionOutputSchema, type ExtractionCandidate } from "@docreview/contracts";
import { validateExtraction } from "@docreview/core";
import {
  LEASE_MS,
  LEASE_RENEW_MS,
  claimVersion,
  completeExtraction,
  failExtraction,
  recordResponse,
  renewLease,
  startAttempt,
  type Db,
} from "@docreview/db";
import type { Redis } from "ioredis";
import { ExtractionError } from "./errors.js";
import type { Llm } from "./llm.js";
import { parsePdf, withoutNul } from "./pdf.js";
import { buildPrompt } from "./prompt.js";

export interface WorkerDependencies {
  db: Db;
  redis: Redis;
  llm: Llm;
  llmTimeoutMs?: number;
  leaseMs?: number;
  renewMs?: number;
}

export type Outcome = "skipped" | "extracted" | "queued" | "failed" | "lost";

function readResponse(raw: string): ExtractionCandidate[] {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new ExtractionError("The model did not return valid JSON", { retryable: true });
  }
  const parsed = extractionOutputSchema.safeParse(json);
  if (!parsed.success) {
    throw new ExtractionError("The model's response did not have the expected shape", {
      retryable: true,
    });
  }
  const clean = (text: string | null) => (text === null ? null : withoutNul(text));
  return parsed.data.fields.map((candidate) => ({
    field: candidate.field,
    value: clean(candidate.value),
    quote: clean(candidate.quote),
    reason: clean(candidate.reason),
  }));
}

/**
 * Extracts one version. Safe to call any number of times: only the caller that
 * claims a queued version does anything.
 */
export async function processVersion(
  { db, redis, llm, llmTimeoutMs = 60_000, leaseMs = LEASE_MS, renewMs = LEASE_RENEW_MS }: WorkerDependencies,
  versionId: string,
): Promise<Outcome> {
  const claim = await claimVersion(db, versionId, leaseMs);
  if (!claim) return "skipped";

  const lostLease = new AbortController();
  const heartbeat = setInterval(() => {
    renewLease(db, claim, { leaseMs }).then(
      (owned) => {
        if (!owned) lostLease.abort();
      },
      (error: unknown) => console.error(`could not renew the lease of ${versionId}:`, error),
    );
  }, renewMs);

  let attemptId: string | undefined;
  try {
    const text = await parsePdf(claim.file);
    const request = { documentType: claim.documentType, text };
    const prompt = buildPrompt(request);
    attemptId = await startAttempt(db, claim, { parsedText: text, model: llm.model, prompt });

    const timeout = AbortSignal.timeout(llmTimeoutMs);
    const raw = withoutNul(
      await llm
        .extract(prompt, request, AbortSignal.any([timeout, lostLease.signal]))
        .catch((error: unknown) => {
          if (!timeout.aborted) throw error;
          throw new ExtractionError("The model did not answer in time", { retryable: true });
        }),
    );
    await recordResponse(db, attemptId, raw);

    const results = validateExtraction(claim.documentType, text, readResponse(raw));
    return (await completeExtraction(db, redis, claim, attemptId, results)) ? "extracted" : "lost";
  } catch (error) {
    // An unexpected error may be temporary, so it gets the remaining attempts.
    const known = error instanceof ExtractionError;
    console.error(`extraction of ${versionId} failed:`, known ? error.message : error);
    const status = await failExtraction(db, claim, {
      message: known ? error.message : "Unexpected error during extraction",
      retryable: known ? error.retryable : true,
      attemptId,
    });
    return status ?? "lost";
  } finally {
    clearInterval(heartbeat);
  }
}
