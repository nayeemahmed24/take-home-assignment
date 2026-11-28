import { FIELD_VALUE_SCHEMAS, type Review, type ReviewRequest } from "@docreview/contracts";
import type { Db } from "./client.js";
import { lockDocument } from "./uploads.js";
import { toReview } from "./views.js";

export type ReviewOutcome =
  | { status: "created"; review: Review }
  | { status: "not_found" }
  /** A newer version has been extracted; this value is history. */
  | { status: "superseded" }
  | { status: "invalid"; message: string };

/**
 * Adds a review beside a value. The value itself never changes, and earlier
 * reviews are kept.
 *
 * Only the newest extracted version accepts reviews. The document lock orders
 * this against the commit of a newer extraction: either the commit sees this
 * review and can carry it, or this call is refused. No review is lost between.
 */
export async function reviewValue(
  db: Db,
  valueId: string,
  request: ReviewRequest,
): Promise<ReviewOutcome> {
  const target = await db.extractedValue.findUnique({
    where: { id: valueId },
    select: {
      fieldType: true,
      version: { select: { documentId: true, versionNo: true } },
    },
  });
  if (!target) return { status: "not_found" };
  const { documentId, versionNo } = target.version;

  const correctedValue = request.action === "correct" ? request.value : null;
  if (correctedValue !== null) {
    const valid = FIELD_VALUE_SCHEMAS[target.fieldType].safeParse(correctedValue);
    if (!valid.success) {
      return { status: "invalid", message: valid.error.issues[0]?.message ?? "Invalid value" };
    }
  }

  return db.$transaction(
    async (tx): Promise<ReviewOutcome> => {
      await lockDocument(tx, documentId);
      const newer = await tx.documentVersion.count({
        where: { documentId, status: "extracted", versionNo: { gt: versionNo } },
      });
      if (newer > 0) return { status: "superseded" };

      const row = await tx.review.create({
        data: {
          valueId,
          action: correctedValue === null ? "approved" : "corrected",
          correctedValue,
          note: request.note || null,
        },
      });
      return { status: "created", review: toReview(row) };
    },
    { maxWait: 10_000, timeout: 20_000 },
  );
}
