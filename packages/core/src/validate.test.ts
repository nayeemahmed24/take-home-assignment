import { FIELD_DEFINITIONS, type DocumentType, type ExtractionCandidate } from "@docreview/contracts";
import { describe, expect, it } from "vitest";
import { validateExtraction } from "./validate.js";

// The relevant text of each sample document, with its real line wraps.
const samples: Record<DocumentType, string> = {
  invoice: `MERIDIAN OFFICE SUPPLIES LLC
482 Commerce Way, Suite 210
INVOICE
Invoice Number: INV-2025-0847
Issue Date: 2025-09-14
Due Date: 2025-10-14
 Subtotal: $4,815.00
 Total Due: $5,230.29`,
  lease: `1. PARTIES. This Lease Agreement is entered into between Harborview
Residential LP ("Landlord") and Dana Okafor ("Tenant").
2. TERM. The initial term of this Lease shall be twenty-four (24)
months, commencing on March 1, 2025 and ending on February 28, 2027,
3. RENT. Tenant shall pay Landlord monthly rent of $2,350.00, due on
4. SECURITY DEPOSIT. Upon execution of this Agreement, Tenant shall
deposit with Landlord the sum of $3,525.00 as a security deposit,`,
  market_report: `Reporting Period: Q3 2025
Market Area: Eastport-Harborview Submarket
third quarter. The overall vacancy rate declined to 4.2%, down from
Average asking rent for a one-bedroom unit reached $1,985 per month,
a year-over-year increase of 3.8%. Two-bedroom units averaged $2,540`,
};

type Answer = [field: string, value: string, quote: string, stored: string];

// One correct answer for every field in the fixtures, quoted on one line.
const answers: Record<DocumentType, Answer[]> = {
  invoice: [
    ["invoice_number", "INV-2025-0847", "Invoice Number: INV-2025-0847", "INV-2025-0847"],
    ["issue_date", "2025-09-14", "Issue Date: 2025-09-14", "2025-09-14"],
    ["due_date", "2025-10-14", "Due Date: 2025-10-14", "2025-10-14"],
    ["vendor_name", "Meridian Office Supplies LLC", "MERIDIAN OFFICE SUPPLIES LLC", "MERIDIAN OFFICE SUPPLIES LLC"],
    ["total_amount", "5230.29", "Total Due: $5,230.29", "5230.29"],
  ],
  lease: [
    ["tenant_name", "Dana Okafor", 'and Dana Okafor ("Tenant")', "Dana Okafor"],
    ["monthly_rent", "2350", "monthly rent of $2,350.00", "2350.00"],
    ["security_deposit", "3525.00", "the sum of $3,525.00 as a security deposit", "3525.00"],
    ["lease_start", "2025-03-01", "commencing on March 1, 2025", "2025-03-01"],
    ["term_months", "24", "shall be twenty-four (24) months", "24"],
  ],
  market_report: [
    ["report_quarter", "Q3 2025", "Reporting Period: Q3 2025", "Q3 2025"],
    ["market_area", "Eastport-Harborview Submarket", "Market Area: Eastport-Harborview Submarket", "Eastport-Harborview Submarket"],
    ["vacancy_rate", "4.2", "vacancy rate declined to 4.2%", "4.2"],
    ["average_rent_1br", "1985", "one-bedroom unit reached $1,985 per month", "1985.00"],
    ["year_over_year_rent_growth", "3.8", "a year-over-year increase of 3.8%", "3.8"],
  ],
};

const candidates = (type: DocumentType): ExtractionCandidate[] =>
  answers[type].map(([field, value, quote]) => ({ field, value, quote, reason: null }));

const one = (candidate: Partial<ExtractionCandidate>, text = samples.invoice) =>
  validateExtraction("invoice", text, [
    { field: "total_amount", value: "5230.29", quote: "Total Due: $5,230.29", reason: null, ...candidate },
  ]).find((r) => r.field === "total_amount");

describe("validateExtraction: the sample documents", () => {
  it.each(Object.keys(samples) as DocumentType[])("accepts correct answers for %s", (type) => {
    const results = validateExtraction(type, samples[type], candidates(type));
    const accepted = results.filter((r) => r.value !== null);

    expect(accepted.map((r) => [r.field, r.value])).toEqual(
      answers[type].map(([field, , , stored]) => [field, stored]),
    );
    for (const r of accepted) expect(samples[type]).toContain(r.evidence);
  });

  it("returns every expected field once, in order, with its type", () => {
    for (const type of Object.keys(samples) as DocumentType[]) {
      const results = validateExtraction(type, samples[type], []);
      expect(results.map((r) => ({ field: r.field, type: r.fieldType }))).toEqual(
        FIELD_DEFINITIONS[type],
      );
    }
  });

  it("covers every fixture field, leaving only household income as a gap", () => {
    const gaps = (Object.keys(samples) as DocumentType[]).flatMap((type) =>
      validateExtraction(type, samples[type], candidates(type))
        .filter((r) => r.value === null)
        .map((r) => r.field),
    );
    expect(gaps).toEqual(["median_household_income"]);
  });

  it("stores the document's wrapped text as evidence, not the model's copy", () => {
    const term = validateExtraction("lease", samples.lease, candidates("lease")).find(
      (r) => r.field === "term_months",
    );
    expect(term?.evidence).toBe("shall be twenty-four (24)\nmonths");
  });
});

describe("validateExtraction: gaps", () => {
  const isGap = (result: ReturnType<typeof one>, reason: RegExp) => {
    expect(result?.value).toBeNull();
    expect(result?.evidence).toBeNull();
    expect(result?.gapReason).toMatch(reason);
  };

  it("when the model gives no answer", () => {
    isGap(validateExtraction("invoice", samples.invoice, [])[0], /no answer/);
  });

  it("when the model says it is not there, using its reason", () => {
    isGap(one({ value: null, quote: null, reason: "No total on the page" }), /No total on the page/);
    isGap(one({ value: null, quote: null, reason: null }), /Not found/);
    isGap(one({ value: null, quote: null, reason: "  " }), /Not found/);
  });

  it("when there is no quote", () => {
    isGap(one({ quote: null }), /no quote.*5230\.29/i);
  });

  it("when the quote is not in the document, showing what was claimed", () => {
    const result = one({ quote: "Total Due: $5230.29" });
    isGap(result, /not in the document/);
    expect(result?.gapReason).toContain("5230.29");
    expect(result?.gapReason).toContain("Total Due: $5230.29");
  });

  it("when a real quote does not support the value", () => {
    isGap(one({ value: "9999.00" }), /does not contain this value.*9999\.00/);
  });

  it("when the model gives conflicting answers for one field", () => {
    const answer = { field: "total_amount", reason: null };
    const result = validateExtraction("invoice", samples.invoice, [
      { ...answer, value: "5230.29", quote: "Total Due: $5,230.29" },
      { ...answer, value: "4815.00", quote: "Subtotal: $4,815.00" },
    ]).find((r) => r.field === "total_amount");
    isGap(result, /conflicting/);
  });

  it("keeps a repeated identical answer", () => {
    const answer = { field: "total_amount", value: "5230.29", quote: "Total Due: $5,230.29", reason: null };
    const result = validateExtraction("invoice", samples.invoice, [answer, answer]);
    expect(result.find((r) => r.field === "total_amount")?.value).toBe("5230.29");
  });

  it("shortens a very long rejected quote", () => {
    expect(one({ quote: "x".repeat(5000) })?.gapReason?.length).toBeLessThan(600);
  });

  it("ignores fields that were not asked for", () => {
    const results = validateExtraction("invoice", samples.invoice, [
      { field: "bank_account", value: "1", quote: "INVOICE", reason: null },
    ]);
    expect(results.map((r) => r.field)).not.toContain("bank_account");
  });
});
