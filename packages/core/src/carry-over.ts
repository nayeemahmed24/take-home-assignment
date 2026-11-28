import { findEvidence, type EvidenceMatch } from "./evidence.js";
import type { FieldResult } from "./validate.js";

export interface PreviousReview {
  id: number;
  action: "approved" | "corrected";
  correctedValue: string | null;
  note: string | null;
}

/** A field of the nearest earlier extracted version, with its latest review. */
export interface PreviousValue {
  id: string;
  field: string;
  value: string | null;
  evidence: string | null;
  review: PreviousReview | null;
}

export type CarriedReview = Omit<PreviousReview, "id"> & { sourceReviewId: number };

export type CarryResult = FieldResult & {
  /** Set whenever the earlier version had this field, so both can be shown. */
  previousValueId: string | null;
  /** The review to copy onto the new value. Null means a person must look. */
  carriedReview: CarriedReview | null;
};

const overlap = (a: EvidenceMatch, b: EvidenceMatch) => a.start < b.end && b.start < a.end;

/**
 * Finds the passage a reviewer approved inside the new version's text. If it
 * occurs more than once, only an occurrence the new quote touches will do.
 */
function reviewedPassage(text: string, reviewedQuote: string, newQuote: string): string | null {
  const occurrences = findEvidence(text, reviewedQuote);
  if (occurrences.length <= 1) return occurrences[0]?.text ?? null;

  const quoted = findEvidence(text, newQuote);
  return occurrences.find((old) => quoted.some((now) => overlap(old, now)))?.text ?? null;
}

/**
 * Decides which reviews survive a new version. A review is carried only if the
 * value is unchanged and the reviewed quote is still in the new text. The
 * carried value then keeps that quote as its evidence. Gaps never carry,
 * because there is no evidence to compare.
 */
export function carryOver(
  newText: string,
  current: readonly FieldResult[],
  previous: readonly PreviousValue[],
): CarryResult[] {
  return current.map((result) => {
    const before = previous.find((p) => p.field === result.field);
    const pending: CarryResult = {
      ...result,
      previousValueId: before?.id ?? null,
      carriedReview: null,
    };

    if (result.value === null || !before?.review || before.evidence === null) return pending;
    if (result.value !== before.value) return pending;

    const evidence = reviewedPassage(newText, before.evidence, result.evidence);
    if (evidence === null) return pending;

    const { id, ...review } = before.review;
    return {
      ...result,
      evidence,
      previousValueId: before.id,
      carriedReview: { sourceReviewId: id, ...review },
    };
  });
}
