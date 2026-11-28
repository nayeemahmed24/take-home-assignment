import type { ExtractionCandidate } from "@docreview/contracts";
import { describe, expect, it } from "vitest";
import { carryOver, type PreviousValue } from "./carry-over.js";
import { validateExtraction, type FieldResult } from "./validate.js";

const invoiceV1 = `MERIDIAN OFFICE SUPPLIES LLC
482 Commerce Way, Suite 210
Eastport, CA 94702
INVOICE
Invoice Number: INV-2025-0847
Issue Date: 2025-09-14
Due Date: 2025-10-14
Payment Terms: Net 30
 Subtotal: $4,815.00
 Total Due: $5,230.29
Please reference the invoice number on all payments.`;

const invoiceV2 = `MERIDIAN OFFICE SUPPLIES LLC
482 Commerce Way, Suite 210
Eastport, CA 94702
INVOICE (REVISED)
Invoice Number: INV-2025-0847
Issue Date: 2025-09-14
Due Date: 2025-11-13
Payment Terms: Net 60
 Subtotal: $5,640.00
 Total Due: $6,126.45
This revised invoice supersedes the version issued on 2025-09-14 and
reflects two additional ergonomic chairs and updated payment terms.
Please reference the invoice number on all payments.`;

type Answer = [field: string, value: string, quote: string];

const v1Answers: Answer[] = [
  ["invoice_number", "INV-2025-0847", "Invoice Number: INV-2025-0847"],
  ["issue_date", "2025-09-14", "Issue Date: 2025-09-14"],
  ["due_date", "2025-10-14", "Due Date: 2025-10-14"],
  ["vendor_name", "MERIDIAN OFFICE SUPPLIES LLC", "MERIDIAN OFFICE SUPPLIES LLC"],
  ["total_amount", "5230.29", "Total Due: $5,230.29"],
];
const v2Answers: Answer[] = [
  ...v1Answers.slice(0, 2),
  ["due_date", "2025-11-13", "Due Date: 2025-11-13"],
  v1Answers[3]!,
  ["total_amount", "6126.45", "Total Due: $6,126.45"],
];

const extract = (text: string, answers: Answer[]): FieldResult[] =>
  validateExtraction(
    "invoice",
    text,
    answers.map(([field, value, quote]): ExtractionCandidate => ({ field, value, quote, reason: null })),
  );

/** Version 1 as stored, with every value approved. */
const approved = (results: FieldResult[]): PreviousValue[] =>
  results.map((r, i) => ({
    id: `v1-${r.field}`,
    field: r.field,
    value: r.value,
    evidence: r.evidence,
    review: { id: i + 1, action: "approved", correctedValue: null, note: null },
  }));

const reviewedV1 = approved(extract(invoiceV1, v1Answers));

const compare = (text: string, answers: Answer[], previous = reviewedV1) =>
  carryOver(text, extract(text, answers), previous);

const pending = (results: ReturnType<typeof compare>) =>
  results.filter((r) => r.carriedReview === null).map((r) => r.field);

const field = (results: ReturnType<typeof compare>, name: string) =>
  results.find((r) => r.field === name)!;

/** Replaces one field's answer. */
const withAnswer = (answers: Answer[], replacement: Answer): Answer[] =>
  answers.map((answer) => (answer[0] === replacement[0] ? replacement : answer));

describe("carryOver: the revised invoice", () => {
  it("leaves exactly the two changed fields to review", () => {
    expect(pending(compare(invoiceV2, v2Answers))).toEqual(["due_date", "total_amount"]);
  });

  it("copies the review and records where it came from", () => {
    expect(field(compare(invoiceV2, v2Answers), "invoice_number")).toMatchObject({
      previousValueId: "v1-invoice_number",
      carriedReview: { sourceReviewId: 1, action: "approved", correctedValue: null, note: null },
    });
  });

  it("links changed values to the previous ones, so both can be shown", () => {
    expect(field(compare(invoiceV2, v2Answers), "total_amount")).toMatchObject({
      value: "6126.45",
      previousValueId: "v1-total_amount",
      carriedReview: null,
    });
  });

  it("carries over when the model quotes another passage but the reviewed quote is unique", () => {
    const answers = withAnswer(v2Answers, [
      "issue_date",
      "2025-09-14",
      "the version issued on 2025-09-14",
    ]);
    expect(field(compare(invoiceV2, answers), "issue_date")).toMatchObject({
      evidence: "Issue Date: 2025-09-14",
      carriedReview: { sourceReviewId: 2 },
    });
  });

  it("keeps the reviewed quote when the model quotes a shorter passage", () => {
    const shorter = withAnswer(v1Answers, ["total_amount", "5230.29", "$5,230.29"]);
    expect(field(compare(invoiceV1, shorter), "total_amount")).toMatchObject({
      evidence: "Total Due: $5,230.29",
      carriedReview: { sourceReviewId: 5 },
    });
  });
});

describe("carryOver: text that moves", () => {
  it("survives inserted paragraphs and different line wrapping", () => {
    const shifted = `NOTICE: our remittance address has changed.\n\n${invoiceV1}`
      .replace("Total Due: $5,230.29", "Total Due:\n   $5,230.29");
    const results = compare(shifted, v1Answers);

    expect(pending(results)).toEqual([]);
    expect(field(results, "total_amount").evidence).toBe("Total Due:\n   $5,230.29");
  });
});

describe("carryOver: changed values and evidence", () => {
  it("asks again when the wording around the value changes", () => {
    const reworded = invoiceV1.replace("Total Due:", "Balance Due:");
    const answers = withAnswer(v1Answers, ["total_amount", "5230.29", "Balance Due: $5,230.29"]);
    expect(pending(compare(reworded, answers))).toEqual(["total_amount"]);
  });

  it("asks again when the quote is still there but the value differs", () => {
    const amended = `${invoiceV1}\nAmended Total: $6,000.00`;
    const answers = withAnswer(v1Answers, ["total_amount", "6000.00", "Amended Total: $6,000.00"]);
    expect(pending(compare(amended, answers))).toEqual(["total_amount"]);
  });
});

describe("carryOver: a reviewed quote that appears more than once", () => {
  // Reviewed on version 1 with a bare quote, which version 2 contains twice.
  const bare = approved(
    extract(invoiceV1, withAnswer(v1Answers, ["issue_date", "2025-09-14", "2025-09-14"])),
  );

  it("carries over when the new quote covers one of the occurrences", () => {
    const answers = withAnswer(v2Answers, ["issue_date", "2025-09-14", "issued on 2025-09-14"]);
    const result = field(compare(invoiceV2, answers, bare), "issue_date");

    expect(result.carriedReview).not.toBeNull();
    expect(result.evidence).toBe("2025-09-14");
  });

  it("asks again when the new quote points somewhere else", () => {
    const text = `${invoiceV2}\nDated: September 14, 2025`;
    const answers = withAnswer(v2Answers, ["issue_date", "2025-09-14", "Dated: September 14, 2025"]);
    const result = field(compare(text, answers, bare), "issue_date");

    expect(result.carriedReview).toBeNull();
    expect(result.evidence).toBe("Dated: September 14, 2025");
  });
});

describe("carryOver: corrections", () => {
  it("keeps the corrected value and note", () => {
    const previous = reviewedV1.map((p) =>
      p.field === "vendor_name"
        ? { ...p, review: { id: 9, action: "corrected" as const, correctedValue: "Meridian", note: "short name" } }
        : p,
    );
    expect(field(compare(invoiceV2, v2Answers, previous), "vendor_name")).toMatchObject({
      value: "MERIDIAN OFFICE SUPPLIES LLC",
      carriedReview: { sourceReviewId: 9, action: "corrected", correctedValue: "Meridian", note: "short name" },
    });
  });
});

describe("carryOver: gaps and missing history", () => {
  it("never carries a gap, even a corrected one", () => {
    const previous = reviewedV1.map((p) =>
      p.field === "invoice_number"
        ? { ...p, value: null, evidence: null, review: { id: 9, action: "corrected" as const, correctedValue: "INV-2025-0847", note: null } }
        : p,
    );
    expect(field(compare(invoiceV2, v2Answers, previous), "invoice_number")).toMatchObject({
      previousValueId: "v1-invoice_number",
      carriedReview: null,
    });
  });

  it("does not carry onto a new gap", () => {
    const result = field(compare(invoiceV2, v2Answers.slice(1)), "invoice_number");
    expect(result).toMatchObject({ value: null, previousValueId: "v1-invoice_number", carriedReview: null });
  });

  it("does not carry what was never reviewed, and keeps the new evidence", () => {
    const previous = reviewedV1.map((p) => ({ ...p, review: null }));
    const answers = withAnswer(v2Answers, ["issue_date", "2025-09-14", "issued on 2025-09-14"]);
    const results = compare(invoiceV2, answers, previous);

    expect(pending(results)).toHaveLength(5);
    expect(field(results, "issue_date").evidence).toBe("issued on 2025-09-14");
  });

  it("treats a first version as entirely pending", () => {
    const results = compare(invoiceV1, v1Answers, []);
    expect(results.every((r) => r.carriedReview === null && r.previousValueId === null)).toBe(true);
  });

  it("does not change its inputs", () => {
    const current = extract(invoiceV2, v2Answers);
    const copy = structuredClone({ current, reviewedV1 });
    carryOver(invoiceV2, current, reviewedV1);
    expect({ current, reviewedV1 }).toEqual(copy);
  });
});
