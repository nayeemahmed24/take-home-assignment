/**
 * The state machine of a document version. Every change is conditional, so
 * two processes can never both own one version. Times are compared using the
 * database clock.
 *
 *   queued -> extracting -> extracted
 *                        -> queued (retry) -> ...
 *                        -> failed -> queued (manual retry)
 */
import { randomUUID } from "node:crypto";
import type { DocumentType } from "@docreview/contracts";
import { carryOver, type FieldResult, type PreviousValue } from "@docreview/core";
import type { Db } from "./client.js";
import { Prisma } from "./generated/prisma/client.js";
import { lockDocument } from "./uploads.js";

export const LEASE_MS = 60_000;
export const LEASE_RENEW_MS = 10_000;
export const MAX_ATTEMPTS = 3;
/** However healthy its lease looks, an extraction older than this is stuck. */
export const MAX_RUN_MS = 5 * 60_000;
/** Wait before attempt 2 and attempt 3. */
export const RETRY_DELAYS_MS = [5_000, 30_000] as const;

const now = Prisma.sql`timezone('utc', now())`;
const fromNow = (ms: number) => Prisma.sql`${now} + ${Math.round(ms)}::int * interval '1 millisecond'`;

export interface Claim {
  versionId: string;
  documentId: string;
  documentType: DocumentType;
  file: Uint8Array;
  attemptNo: number;
  /** Proves ownership. A worker holding an old token cannot write anything. */
  leaseToken: string;
}

/** Takes ownership of a queued version. Null if there is nothing to do. */
export async function claimVersion(
  db: Db,
  versionId: string,
  leaseMs = LEASE_MS,
): Promise<Claim | null> {
  const leaseToken = randomUUID();
  // A retry waits for its delay; a fresh version (no attempts) is due at once.
  const claimed = await db.$executeRaw`
    UPDATE document_versions
       SET status = 'extracting', attempts = attempts + 1, error = NULL,
           lease_token = ${leaseToken}, started_at = ${now},
           lease_expires_at = ${fromNow(leaseMs)}
     WHERE id = ${versionId} AND status = 'queued'
       AND (attempts = 0 OR next_run_at <= ${now})`;
  if (claimed === 0) return null;

  const row = await db.documentVersion.findUniqueOrThrow({
    where: { id: versionId },
    select: { documentId: true, file: true, attempts: true, document: { select: { type: true } } },
  });
  return {
    versionId,
    documentId: row.documentId,
    documentType: row.document.type,
    file: row.file,
    attemptNo: row.attempts,
    leaseToken,
  };
}

/** Extends the lease. False means ownership is lost and the work should stop. */
export async function renewLease(
  db: Db,
  claim: Claim,
  options: { leaseMs?: number; maxRunMs?: number } = {},
): Promise<boolean> {
  const { leaseMs = LEASE_MS, maxRunMs = MAX_RUN_MS } = options;
  const renewed = await db.$executeRaw`
    UPDATE document_versions SET lease_expires_at = ${fromNow(leaseMs)}
     WHERE id = ${claim.versionId} AND status = 'extracting'
       AND lease_token = ${claim.leaseToken} AND started_at > ${fromNow(-maxRunMs)}`;
  return renewed > 0;
}

/** Records a run before the model is called, so the prompt survives a crash. */
export async function startAttempt(
  db: Db,
  claim: Claim,
  details: { parsedText: string; model: string; prompt: string },
): Promise<string> {
  const { parsedText, model, prompt } = details;
  return db.$transaction(async (tx) => {
    await tx.documentVersion.updateMany({
      where: { id: claim.versionId, leaseToken: claim.leaseToken },
      data: { parsedText },
    });
    const attempt = await tx.extractionAttempt.create({
      data: { versionId: claim.versionId, attemptNo: claim.attemptNo, model, prompt },
      select: { id: true },
    });
    return attempt.id;
  });
}

/** Stored as soon as it arrives, before anything can reject it. */
export async function recordResponse(db: Db, attemptId: string, rawResponse: string) {
  await db.extractionAttempt.update({ where: { id: attemptId }, data: { rawResponse } });
}

const latestReview = { reviews: { orderBy: { id: "desc" }, take: 1 } } as const;

/** The values of the nearest earlier version that extracted successfully. */
async function previousValues(
  tx: Prisma.TransactionClient,
  documentId: string,
  versionNo: number,
): Promise<PreviousValue[]> {
  const earlier = await tx.documentVersion.findFirst({
    where: { documentId, status: "extracted", versionNo: { lt: versionNo } },
    orderBy: { versionNo: "desc" },
    select: { extractedValues: { include: latestReview } },
  });
  return (earlier?.extractedValues ?? []).map(({ id, field, value, evidence, reviews }) => ({
    id,
    field,
    value,
    evidence,
    review: reviews[0] ?? null,
  }));
}

/**
 * Stores the values, copies the reviews that still apply and marks the version
 * extracted, all or nothing. Returns false, writing nothing, if this worker no
 * longer owns the version.
 *
 * The document lock orders this against reviews: a review made meanwhile is
 * either seen here and carried, or is refused afterwards.
 */
export async function completeExtraction(
  db: Db,
  claim: Claim,
  attemptId: string,
  results: readonly FieldResult[],
): Promise<boolean> {
  return db.$transaction(
    async (tx) => {
      await lockDocument(tx, claim.documentId);
      const owned = await tx.$queryRaw<{ version_no: number; parsed_text: string }[]>`
        SELECT version_no, parsed_text FROM document_versions
         WHERE id = ${claim.versionId} AND status = 'extracting'
           AND lease_token = ${claim.leaseToken}
           FOR UPDATE`;
      const [version] = owned;
      if (!version) return false;

      const previous = await previousValues(tx, claim.documentId, version.version_no);
      for (const result of carryOver(version.parsed_text, results, previous)) {
        const { carriedReview, ...value } = result;
        await tx.extractedValue.create({
          data: {
            versionId: claim.versionId,
            ...value,
            reviews: carriedReview
              ? {
                  create: {
                    action: carriedReview.action,
                    correctedValue: carriedReview.correctedValue,
                    note: carriedReview.note,
                    carriedFrom: { connect: { id: carriedReview.sourceReviewId } },
                  },
                }
              : undefined,
          },
        });
      }

      await tx.documentVersion.update({
        where: { id: claim.versionId },
        data: { status: "extracted", error: null, leaseToken: null, leaseExpiresAt: null },
      });
      await tx.extractionAttempt.update({
        where: { id: attemptId },
        data: { outcome: "succeeded", finishedAt: new Date() },
      });
      return true;
    },
    { maxWait: 10_000, timeout: 20_000 },
  );
}

/**
 * Ends a run that went wrong. Retryable errors requeue until the attempts are
 * used up. Returns the new status, or null if ownership was already lost.
 */
export async function failExtraction(
  db: Db,
  claim: Claim,
  failure: { message: string; retryable: boolean; attemptId?: string },
): Promise<"queued" | "failed" | null> {
  const { message, retryable, attemptId } = failure;
  const retry = retryable && claim.attemptNo < MAX_ATTEMPTS;
  const status = retry ? "queued" : "failed";
  const delay = retry ? (RETRY_DELAYS_MS[claim.attemptNo - 1] ?? 30_000) : 0;

  return db.$transaction(async (tx) => {
    if (attemptId) {
      await tx.extractionAttempt.update({
        where: { id: attemptId },
        data: { outcome: "failed", error: message, finishedAt: new Date() },
      });
    }
    const changed = await tx.$executeRaw`
      UPDATE document_versions
         SET status = ${status}::"VersionStatus", error = ${message},
             next_run_at = ${fromNow(delay)}, lease_token = NULL, lease_expires_at = NULL
       WHERE id = ${claim.versionId} AND status = 'extracting'
         AND lease_token = ${claim.leaseToken}`;
    return changed > 0 ? status : null;
  });
}

export interface Recovered {
  versionId: string;
  status: "queued" | "failed";
}

/**
 * Takes back versions whose worker died (lease expired) or hangs (running too
 * long). Their old lease token stops working.
 */
export async function recoverStuck(db: Db, maxRunMs = MAX_RUN_MS): Promise<Recovered[]> {
  const message = `The extraction did not finish after ${MAX_ATTEMPTS} attempts`;
  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string; status: "queued" | "failed" }[]>`
      UPDATE document_versions
         SET status = (CASE WHEN attempts >= ${MAX_ATTEMPTS}::int THEN 'failed' ELSE 'queued' END)::"VersionStatus",
             error = CASE WHEN attempts >= ${MAX_ATTEMPTS}::int THEN ${message}
                          ELSE 'The worker stopped before finishing; trying again' END,
             next_run_at = ${now}, lease_token = NULL, lease_expires_at = NULL
       WHERE status = 'extracting'
         AND (lease_expires_at < ${now} OR started_at < ${fromNow(-maxRunMs)})
      RETURNING id, status::text AS status`;
    if (rows.length > 0) {
      await tx.extractionAttempt.updateMany({
        where: { versionId: { in: rows.map((row) => row.id) }, outcome: "running" },
        data: { outcome: "failed", error: "The worker stopped", finishedAt: new Date() },
      });
    }
    return rows.map((row) => ({ versionId: row.id, status: row.status }));
  });
}

/** Queued versions that have been due for a while: their job may have been lost. */
export async function overdueVersions(db: Db, graceMs: number, limit = 500): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM document_versions
     WHERE status = 'queued' AND next_run_at <= ${fromNow(-graceMs)}
     ORDER BY next_run_at
     LIMIT ${limit}::int`;
  return rows.map((row) => row.id);
}

export interface RetryResult {
  versionId: string;
  status: "queued" | "extracting" | "extracted" | "failed";
  /** True if this call moved the version from failed to queued. */
  requeued: boolean;
}

/**
 * Gives a failed version a fresh set of attempts. Any other state is left
 * alone, so repeated clicks are harmless. Null for an unknown version.
 */
export async function retryVersion(
  db: Db,
  documentId: string,
  versionNo: number,
): Promise<RetryResult | null> {
  const changed = await db.$executeRaw`
    UPDATE document_versions
       SET status = 'queued', attempts = 0, error = NULL, next_run_at = ${now}
     WHERE document_id = ${documentId} AND version_no = ${versionNo}::int AND status = 'failed'`;
  const row = await db.documentVersion.findUnique({
    where: { documentId_versionNo: { documentId, versionNo } },
    select: { id: true, status: true },
  });
  return row ? { versionId: row.id, status: row.status, requeued: changed > 0 } : null;
}
