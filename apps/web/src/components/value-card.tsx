"use client";

import { FIELD_VALUE_SCHEMAS, type ExtractedValue, type ReviewRequest } from "@docreview/contracts";
import { useState, type FormEvent } from "react";
import { reviewValue } from "../lib/api";
import {
  CHANGE_LABELS,
  FORMAT_HINTS,
  STATE_LABELS,
  changeKind,
  describeChange,
  displayValue,
  fieldLabel,
} from "../lib/review";
import { CurrentValue, PastReview } from "./review-details";

interface Props {
  value: ExtractedValue;
  /** False for history: values of a version that has been superseded. */
  reviewable: boolean;
  onReviewed: () => void;
}

function Evidence({ quote, gapReason }: { quote: string | null; gapReason: string | null }) {
  return quote === null ? (
    <p className="gap-reason">
      <strong>Gap:</strong> {gapReason}
    </p>
  ) : (
    <blockquote>{quote}</blockquote>
  );
}

function Previous({ value }: { value: ExtractedValue }) {
  const change = describeChange(value);
  const before = value.previous;
  if (!change || !before) return null;

  return (
    <div className="previous">
      <strong>{change}</strong>
      <div className="columns">
        <div>
          <div className="muted">v{before.versionNo} value</div>
          <div className="old-value">
            {before.value === null ? "No value" : displayValue(value.fieldType, before.value)}
          </div>
          <PastReview type={value.fieldType} review={before.review} />
        </div>
        <div>
          <div className="muted">v{before.versionNo} source</div>
          <Evidence quote={before.evidence} gapReason={before.gapReason} />
        </div>
      </div>
    </div>
  );
}

export function ValueCard({ value, reviewable, onReviewed }: Props) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const { fieldType, reviewState, effectiveValue } = value;
  const latest = value.reviews.at(-1) ?? null;
  const isGap = value.value === null;
  const isCorrected = latest !== null && latest.correctedValue !== null;
  const label = fieldLabel(value.field);
  const changed = changeKind(value);

  async function send(review: ReviewRequest) {
    setBusy(true);
    setProblem(null);
    try {
      await reviewValue(value.id, review);
      setEditing(false);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The review was not saved");
    } finally {
      setBusy(false);
      // Also after a refusal: a newer version may have arrived.
      onReviewed();
    }
  }

  function saveCorrection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const corrected = String(form.get("value")).trim();
    const note = String(form.get("note")).trim();
    const valid = FIELD_VALUE_SCHEMAS[fieldType].safeParse(corrected);
    if (!valid.success) return setProblem(valid.error.issues[0]?.message ?? "Invalid value");
    void send({ action: "correct", value: corrected, ...(note && { note }) });
  }

  // Approving means "the extraction is right", so it is pointless once approved.
  const canApprove = reviewState !== "approved";
  const approveLabel = isCorrected
    ? isGap
      ? "Confirm it is missing instead"
      : "Use extracted value instead"
    : isGap
      ? "Confirm it is missing"
      : reviewState === "carried_over"
        ? "Confirm"
        : "Approve";
  const editLabel = isCorrected ? "Edit correction" : effectiveValue === null ? "Enter value" : "Correct";

  const classes = [
    "value",
    reviewState,
    isCorrected && "has-correction",
    changed && `changed changed-${changed}`,
  ];

  return (
    <article className={classes.filter(Boolean).join(" ")} aria-label={label}>
      <header>
        <h3>{label}</h3>
        <span className="badges">
          {changed && <span className="badge changed">{CHANGE_LABELS[changed]}</span>}
          {isGap && <span className="badge failed">Gap</span>}
          {/* A carried correction is still a correction, so both are shown. */}
          {isCorrected && reviewState !== "corrected" && (
            <span className="badge corrected">{STATE_LABELS.corrected}</span>
          )}
          <span className={`badge ${reviewState}`}>{STATE_LABELS[reviewState]}</span>
        </span>
      </header>

      <div className="columns">
        <div>
          <CurrentValue type={fieldType} extracted={value.value} review={latest} />
          {reviewState === "carried_over" && (
            <p className="carried-line">
              {isCorrected ? "Correction" : "Approval"} carried over from an earlier version
            </p>
          )}
        </div>
        <div>
          <div className="muted">Source in this version</div>
          <Evidence quote={value.evidence} gapReason={value.gapReason} />
        </div>
      </div>

      <Previous value={value} />

      {reviewable && !editing && (
        <div className="actions">
          {canApprove && (
            <button type="button" disabled={busy} onClick={() => send({ action: "approve" })}>
              {approveLabel}
            </button>
          )}
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => {
              setProblem(null);
              setEditing(true);
            }}
          >
            {editLabel}
          </button>
        </div>
      )}

      {reviewable && editing && (
        <form className="correction" onSubmit={saveCorrection}>
          <label>
            Correct value for {label.toLowerCase()}
            <input
              name="value"
              type={fieldType === "date" ? "date" : "text"}
              defaultValue={effectiveValue ?? ""}
              autoFocus
            />
            <span className="muted">{FORMAT_HINTS[fieldType]}</span>
          </label>
          <label>
            Note (optional)
            <input name="note" type="text" maxLength={2000} />
          </label>
          <div className="actions">
            <button type="submit" disabled={busy}>
              Save correction
            </button>
            <button type="button" className="secondary" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {problem && (
        <p className="message error" role="alert">
          {problem}
        </p>
      )}
    </article>
  );
}
