import { describeSteps, stepsOf, type ProgressStatus, type StepState } from "../lib/steps";

const SPOKEN: Record<StepState, string> = {
  done: "done",
  current: "in progress",
  failed: "failed",
  upcoming: "remaining",
};

interface Props {
  status: ProgressStatus;
  error?: string | null;
  /** Dots with one caption, for table rows. */
  compact?: boolean;
}

export function Stepper({ status, error = null, compact = false }: Props) {
  const steps = stepsOf(status, error);
  const summary = describeSteps(steps);
  const active = steps.find((step) => step.state === "current" || step.state === "failed");

  return (
    <div className={`stepper ${compact ? "compact" : ""}`}>
      <ol aria-label={`Progress: ${summary}`}>
        {steps.map((step, index) => (
          <li
            key={index}
            className={step.state}
            aria-current={step === active ? "step" : undefined}
            title={`${step.label}: ${SPOKEN[step.state]}`}
          >
            <span className="dot" aria-hidden="true">
              {step.state === "done" ? "✓" : step.state === "failed" ? "✕" : index + 1}
            </span>
            <span className="label">
              {step.label}
              <span className="sr-only">: {SPOKEN[step.state]}</span>
            </span>
          </li>
        ))}
      </ol>
      {compact && (
        <div className={`caption-line ${active?.state ?? "done"}`} aria-hidden="true">
          {active ? active.label : "Extracted"}
        </div>
      )}
    </div>
  );
}
