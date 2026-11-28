import type { ExtractedValue, PreviousValue, Review } from "@docreview/contracts";
import { describe, expect, it } from "vitest";
import { describeChange, describeReview, displayValue, fieldLabel, groupValues } from "./review.js";

const review: Review = {
  id: 1,
  action: "approved",
  correctedValue: null,
  note: null,
  carriedFromReviewId: null,
  createdAt: "2026-01-01T00:00:00.000Z",
};

const before: PreviousValue = {
  versionNo: 1,
  value: "10.00",
  evidence: "Total: $10",
  gapReason: null,
  review,
};

function value(extra: Partial<ExtractedValue> = {}): ExtractedValue {
  return {
    id: "v",
    field: "total_amount",
    fieldType: "money",
    value: "10.00",
    evidence: "Total: $10",
    gapReason: null,
    effectiveValue: "10.00",
    reviewState: "pending",
    reviews: [],
    previous: before,
    ...extra,
  };
}

const gap = { value: null, evidence: null, gapReason: "Not found" };

describe("groupValues", () => {
  it("puts pending values apart and keeps their order", () => {
    const values = [
      value({ id: "a", reviewState: "approved" }),
      value({ id: "b" }),
      value({ id: "c", reviewState: "carried_over" }),
      value({ id: "d" }),
    ];
    const { pending, reviewed } = groupValues(values);
    expect(pending.map((v) => v.id)).toEqual(["b", "d"]);
    expect(reviewed.map((v) => v.id)).toEqual(["a", "c"]);
  });
});

describe("describeChange", () => {
  it("has nothing to say for a first version or a carried review", () => {
    expect(describeChange(value({ previous: null }))).toBeNull();
    expect(describeChange(value({ reviewState: "carried_over" }))).toBeNull();
  });

  it.each([
    ["a changed value", value({ value: "12.00" }), "Value changed since v1"],
    ["changed evidence", value({ evidence: "Due: $10" }), "Same value, but the quote changed since v1"],
    ["a new gap", value(gap), "No longer found, v1 had a value"],
    ["a filled gap", value({ previous: { ...before, ...gap } }), "New, v1 had no value"],
    ["a lasting gap", value({ ...gap, previous: { ...before, ...gap } }), "Also missing in v1"],
    ["an unreviewed repeat", value({ previous: { ...before, review: null } }), "Same as v1, not reviewed there"],
    ["a repeat to confirm", value(), "Same as v1, please confirm"],
  ])("describes %s", (_name, input, expected) => {
    expect(describeChange(input)).toBe(expected);
  });

  it("keeps the comparison after the new value is reviewed", () => {
    expect(describeChange(value({ value: "12.00", reviewState: "approved" }))).toBe(
      "Value changed since v1",
    );
  });
});

describe("display", () => {
  it("labels fields and shows percentages with their sign", () => {
    expect(fieldLabel("average_rent_1br")).toBe("Average rent 1br");
    expect(displayValue("percent", "4.2")).toBe("4.2%");
    expect(displayValue("money", "10.00")).toBe("10.00");
  });

  it("summarizes a review", () => {
    expect(describeReview("money", null)).toBe("Not reviewed");
    expect(describeReview("money", review)).toBe("Approved");
    expect(
      describeReview("percent", { ...review, action: "corrected", correctedValue: "4.3", note: "typo" }),
    ).toBe("Corrected to 4.3%, note: typo");
  });
});
