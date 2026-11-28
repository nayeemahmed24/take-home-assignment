import { describe, expect, it } from "vitest";
import { describeSteps, isInProgress, stepsOf, type ProgressStatus } from "./steps.js";

const states = (status: ProgressStatus, error?: string) => stepsOf(status, error).map((s) => s.state);

describe("stepsOf", () => {
  it.each<[ProgressStatus, string[]]>([
    ["uploading", ["current", "upcoming", "upcoming", "upcoming"]],
    ["queued", ["done", "current", "upcoming", "upcoming"]],
    ["extracting", ["done", "done", "current", "upcoming"]],
    ["extracted", ["done", "done", "done", "done"]],
    ["failed", ["done", "done", "failed", "upcoming"]],
  ])("marks done, current and remaining steps while %s", (status, expected) => {
    expect(states(status)).toEqual(expected);
  });

  it("names a failure and a pending retry", () => {
    expect(stepsOf("failed")[2]?.label).toBe("Failed");
    expect(stepsOf("queued", "busy")[1]?.label).toBe("Waiting to retry");
    expect(stepsOf("uploading")[0]?.label).toBe("Uploading");
  });
});

describe("isInProgress", () => {
  it("is true only until the version finishes, either way", () => {
    expect(["uploading", "queued", "extracting"].every((s) => isInProgress(s as ProgressStatus))).toBe(true);
    expect(isInProgress("extracted")).toBe(false);
    expect(isInProgress("failed")).toBe(false);
  });
});

describe("describeSteps", () => {
  it("says where a version is", () => {
    expect(describeSteps(stepsOf("extracting"))).toBe("Extracting, step 3 of 4");
    expect(describeSteps(stepsOf("failed"))).toBe("Failed, step 3 of 4");
    expect(describeSteps(stepsOf("extracted"))).toBe("Extracted, all 4 steps done");
  });
});
