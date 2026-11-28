import type { Progress, ReviewState } from "@docreview/contracts";

export interface ReviewFacts {
  action: "approved" | "corrected";
  correctedValue: string | null;
  carriedFromReviewId: number | null;
}

/** Reviews are listed oldest first; the last one is in force. */
export function reviewStateOf(reviews: readonly ReviewFacts[]): ReviewState {
  const latest = reviews.at(-1);
  if (!latest) return "pending";
  return latest.carriedFromReviewId === null ? latest.action : "carried_over";
}

/** What the value counts as: the correction if one is in force, else the extraction. */
export function effectiveValue(
  extracted: string | null,
  reviews: readonly ReviewFacts[],
): string | null {
  return reviews.at(-1)?.correctedValue ?? extracted;
}

export function countProgress(states: readonly ReviewState[]): Omit<Progress, "version"> {
  const count = (state: ReviewState) => states.filter((s) => s === state).length;
  return {
    pending: count("pending"),
    approved: count("approved"),
    corrected: count("corrected"),
    carriedOver: count("carried_over"),
    total: states.length,
  };
}
