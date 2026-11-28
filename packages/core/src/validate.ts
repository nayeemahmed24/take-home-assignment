import {
  FIELD_DEFINITIONS,
  type DocumentType,
  type ExtractionCandidate,
  type FieldType,
} from "@docreview/contracts";
import { findEvidence } from "./evidence.js";
import { checkValue } from "./values.js";

/** What gets stored for one field: a value with evidence, or a gap with a reason. */
export type FieldResult = { field: string; fieldType: FieldType } & (
  | { value: string; evidence: string; gapReason: null }
  | { value: null; evidence: null; gapReason: string }
);

const shorten = (text: string, max = 200) =>
  text.length > max ? `${text.slice(0, max)}…` : text;

type Outcome = { value: string; evidence: string } | { gap: string };

function judge(
  type: FieldType,
  documentText: string,
  answers: ExtractionCandidate[],
): Outcome {
  const [answer] = answers;
  if (!answer) return { gap: "The model returned no answer for this field" };
  if (answers.some((other) => other.value !== answer.value)) {
    return { gap: "The model returned conflicting answers for this field" };
  }

  const { value, quote } = answer;
  if (value === null) return { gap: shorten(answer.reason?.trim() || "Not found in the document") };

  // Shown to the reviewer, who can check the claim and correct the gap.
  const claimed = `Model claimed "${shorten(value)}"`;
  if (!quote?.trim()) return { gap: `The model gave no quote. ${claimed}` };

  const [match] = findEvidence(documentText, quote);
  if (!match) {
    return {
      gap: `The quoted passage is not in the document. ${claimed} with quote "${shorten(quote)}"`,
    };
  }

  const check = checkValue(type, value, match.text);
  if (!check.ok) return { gap: `${check.reason}. ${claimed} with quote "${shorten(quote)}"` };

  return { value: check.value, evidence: match.text };
}

/**
 * The only way model output becomes stored values. Returns exactly one result
 * for each field of the document type, in order; anything else is ignored.
 */
export function validateExtraction(
  documentType: DocumentType,
  documentText: string,
  candidates: readonly ExtractionCandidate[],
): FieldResult[] {
  return FIELD_DEFINITIONS[documentType].map(({ field, type }) => {
    const outcome = judge(
      type,
      documentText,
      candidates.filter((candidate) => candidate.field === field),
    );
    const base = { field, fieldType: type };
    return "gap" in outcome
      ? { ...base, value: null, evidence: null, gapReason: outcome.gap }
      : { ...base, value: outcome.value, evidence: outcome.evidence, gapReason: null };
  });
}
