import { describe, expect, it } from "vitest";
import { countProgress, effectiveValue, reviewStateOf } from "./review-state.js";

const approved = { action: "approved" as const, correctedValue: null, carriedFromReviewId: null };
const corrected = { action: "corrected" as const, correctedValue: "10", carriedFromReviewId: null };
const carried = { ...corrected, carriedFromReviewId: 1 };

describe("reviewStateOf: the latest review decides", () => {
  it("is pending without a review", () => {
    expect(reviewStateOf([])).toBe("pending");
  });

  it("follows the last review in the list", () => {
    expect(reviewStateOf([corrected, approved])).toBe("approved");
    expect(reviewStateOf([approved, corrected])).toBe("corrected");
  });

  it("is carried over while the latest review is a copy, until a person acts", () => {
    expect(reviewStateOf([carried])).toBe("carried_over");
    expect(reviewStateOf([carried, approved])).toBe("approved");
  });
});

describe("effectiveValue", () => {
  it("is the extracted value unless the latest review corrects it", () => {
    expect(effectiveValue("5", [])).toBe("5");
    expect(effectiveValue("5", [approved])).toBe("5");
    expect(effectiveValue("5", [corrected])).toBe("10");
    expect(effectiveValue("5", [carried])).toBe("10");
    expect(effectiveValue("5", [corrected, approved])).toBe("5");
  });

  it("lets a correction fill a gap, and leaves an approved gap empty", () => {
    expect(effectiveValue(null, [corrected])).toBe("10");
    expect(effectiveValue(null, [approved])).toBeNull();
  });
});

describe("countProgress", () => {
  it("puts every value in exactly one bucket", () => {
    const progress = countProgress(["pending", "approved", "corrected", "carried_over", "pending"]);
    expect(progress).toEqual({ pending: 2, approved: 1, corrected: 1, carriedOver: 1, total: 5 });
  });

  it("is all zero for no values", () => {
    expect(countProgress([])).toEqual({ pending: 0, approved: 0, corrected: 0, carriedOver: 0, total: 0 });
  });
});
