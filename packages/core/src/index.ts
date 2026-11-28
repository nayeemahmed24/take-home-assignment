// Pure logic: evidence matching, normalization and carry-over. No IO.
export {
  carryOver,
  type CarriedReview,
  type CarryResult,
  type PreviousReview,
  type PreviousValue,
} from "./carry-over.js";
export { findEvidence, type EvidenceMatch } from "./evidence.js";
export { countProgress, effectiveValue, reviewStateOf, type ReviewFacts } from "./review-state.js";
export { validateExtraction, type FieldResult } from "./validate.js";
export { checkValue, type ValueCheck } from "./values.js";
