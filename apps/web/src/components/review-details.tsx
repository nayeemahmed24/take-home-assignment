import type { FieldType, Review } from "@docreview/contracts";
import { displayValue } from "../lib/review";

const shown = (type: FieldType, value: string | null) =>
  value === null ? "No value" : displayValue(type, value);

function Note({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p className="note">
      <span className="caption">Reviewer note</span>
      {text}
    </p>
  );
}

/**
 * The value in force. A correction stands out, with what was extracted crossed
 * out beneath it, so the two cannot be confused.
 */
export function CurrentValue({
  type,
  extracted,
  review,
}: {
  type: FieldType;
  extracted: string | null;
  review: Review | null;
}) {
  const corrected = review?.correctedValue ?? null;

  if (corrected === null) {
    return (
      <>
        <div className="big-value">
          {extracted === null ? <span className="muted">No value</span> : displayValue(type, extracted)}
        </div>
        <Note text={review?.note ?? null} />
      </>
    );
  }
  return (
    <>
      <div className="correction-box">
        <span className="caption">Corrected value</span>
        <div className="big-value">{displayValue(type, corrected)}</div>
      </div>
      <p className="replaced">
        <span className="caption">Extracted value (replaced)</span>
        <s>{shown(type, extracted)}</s>
      </p>
      <Note text={review?.note ?? null} />
    </>
  );
}

/** How a value was reviewed in the earlier version. */
export function PastReview({ type, review }: { type: FieldType; review: Review | null }) {
  if (!review) return <div className="muted">Not reviewed</div>;
  return (
    <>
      {review.correctedValue === null ? (
        <div className="muted">Approved</div>
      ) : (
        <div className="past-correction">
          Corrected to <strong>{displayValue(type, review.correctedValue)}</strong>
        </div>
      )}
      <Note text={review.note} />
    </>
  );
}
