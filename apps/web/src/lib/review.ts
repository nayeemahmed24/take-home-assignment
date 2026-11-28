import type { ExtractedValue, FieldType, Review } from "@docreview/contracts";

/** "average_rent_1br" -> "Average rent 1br" */
export function fieldLabel(field: string): string {
  const words = field.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const displayValue = (type: FieldType, value: string) =>
  type === "percent" ? `${value}%` : value;

/** What to type in a correction, matching the format the server accepts. */
export const FORMAT_HINTS: Record<FieldType, string> = {
  string: "Text, as it should read",
  date: "A date",
  money: "Digits only, for example 5230.29",
  number: "Digits only, for example 24",
  percent: "Digits only, without %, for example 4.2",
};

export const STATE_LABELS: Record<ExtractedValue["reviewState"], string> = {
  pending: "To review",
  approved: "Approved",
  corrected: "Corrected",
  carried_over: "Carried over",
};

/** Pending values first, each group in the order the document type lists them. */
export function groupValues(values: readonly ExtractedValue[]) {
  return {
    pending: values.filter((v) => v.reviewState === "pending"),
    reviewed: values.filter((v) => v.reviewState !== "pending"),
  };
}

export function describeReview(type: FieldType, review: Review | null): string {
  if (!review) return "Not reviewed";
  const what =
    review.correctedValue === null
      ? "Approved"
      : `Corrected to ${displayValue(type, review.correctedValue)}`;
  return review.note ? `${what}, note: ${review.note}` : what;
}

/**
 * How a value differs from the version it was compared with. Null when there is
 * nothing to compare, or the review was carried over because nothing relevant
 * changed.
 */
export function describeChange(value: ExtractedValue): string | null {
  const { previous } = value;
  if (!previous || value.reviewState === "carried_over") return null;
  const v = `v${previous.versionNo}`;

  if (value.value === null) {
    return previous.value === null ? `Also missing in ${v}` : `No longer found, ${v} had a value`;
  }
  if (previous.value === null) return `New, ${v} had no value`;
  if (value.value !== previous.value) return `Value changed since ${v}`;
  if (value.evidence !== previous.evidence) return `Same value, but the quote changed since ${v}`;
  return previous.review ? `Same as ${v}, please confirm` : `Same as ${v}, not reviewed there`;
}
