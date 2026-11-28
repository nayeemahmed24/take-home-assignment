import type { VersionStatus } from "@docreview/contracts";

/** "uploading" exists only in the browser, while the file is being sent. */
export type ProgressStatus = VersionStatus | "uploading";

export type StepState = "done" | "current" | "failed" | "upcoming";

export interface Step {
  label: string;
  state: StepState;
}

const LABELS = ["Uploaded", "Queued", "Extracting", "Extracted"] as const;

/** Which step each status is on. "extracted" is past the last one. */
const POSITION: Record<ProgressStatus, number> = {
  uploading: 0,
  queued: 1,
  extracting: 2,
  extracted: LABELS.length,
  failed: 2,
};

/**
 * The path a version takes, marking what is done, where it is now and what
 * remains. A queued version with an error is waiting for another attempt.
 */
export function stepsOf(status: ProgressStatus, error: string | null = null): Step[] {
  const position = POSITION[status];
  return LABELS.map((label, index) => {
    if (index < position) return { label, state: "done" };
    if (index > position) return { label, state: "upcoming" };
    if (status === "failed") return { label: "Failed", state: "failed" };
    if (status === "uploading") return { label: "Uploading", state: "current" };
    if (status === "queued" && error) return { label: "Waiting to retry", state: "current" };
    return { label, state: "current" };
  });
}

/** The stepper is shown only while this is true; finished versions get a badge. */
export const isInProgress = (status: ProgressStatus) =>
  status === "uploading" || status === "queued" || status === "extracting";

/** One line for screen readers and the compact view. */
export function describeSteps(steps: readonly Step[]): string {
  const at = steps.findIndex((step) => step.state === "current" || step.state === "failed");
  const step = steps[at];
  return step
    ? `${step.label}, step ${at + 1} of ${steps.length}`
    : `Extracted, all ${steps.length} steps done`;
}
