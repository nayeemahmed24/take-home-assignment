import type { VersionStatus } from "@docreview/contracts";
import { describe, expect, it } from "vitest";
import { attentionOf, needsPolling, reviewedBreakdown, summarize, type DocumentRow } from "./summary.js";

function row(status: VersionStatus, pending = 0, extra: Partial<DocumentRow["progress"]> = {}): DocumentRow {
  const progress = { version: 1, pending, approved: 0, corrected: 0, carriedOver: 0, total: pending, ...extra };
  return { id: "d", type: "invoice", title: "t", version: 1, status, error: null, progress };
}

describe("needsPolling", () => {
  it("polls only while something is queued or extracting", () => {
    expect(needsPolling({ documents: [row("extracted"), row("failed")] })).toBe(false);
    expect(needsPolling({ documents: [row("extracted"), row("queued")] })).toBe(true);
    expect(needsPolling({ documents: [row("extracting")] })).toBe(true);
    expect(needsPolling({ documents: [] })).toBe(false);
  });
});

describe("attentionOf", () => {
  it("says what the reviewer has to do", () => {
    expect(attentionOf(row("failed"))).toBe("failed");
    expect(attentionOf(row("queued"))).toBe("working");
    expect(attentionOf(row("extracted", 2))).toBe("review");
    expect(attentionOf(row("extracted", 0))).toBe("done");
  });
});

describe("summarize", () => {
  it("counts documents by what they need, and the values waiting", () => {
    expect(summarize([row("extracted", 5), row("extracted", 2), row("failed"), row("queued")])).toEqual({
      review: 2,
      failed: 1,
      working: 1,
      done: 0,
      pendingValues: 7,
    });
  });
});

describe("reviewedBreakdown", () => {
  it("lists only the buckets that have something", () => {
    expect(reviewedBreakdown(row("extracted", 2, { approved: 1, carriedOver: 3 }))).toBe(
      "1 approved · 3 carried over",
    );
    expect(reviewedBreakdown(row("extracted", 5))).toBe("");
  });
});
