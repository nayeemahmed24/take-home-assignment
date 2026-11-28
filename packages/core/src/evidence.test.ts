import { describe, expect, it } from "vitest";
import { findEvidence } from "./evidence.js";

// Lines taken from the sample documents, including their real line wraps.
const lease = `2. TERM. The initial term of this Lease shall be twenty-four (24)
months, commencing on March 1, 2025 and ending on February 28, 2027,
unless terminated earlier in accordance with this Agreement.

3. RENT. Tenant shall pay Landlord monthly rent of $2,350.00, due on
the first day of each calendar month.`;

const revisedInvoice = `Invoice Number: INV-2025-0847
Issue Date: 2025-09-14
Due Date: 2025-11-13
 Total Due: $6,126.45
This revised invoice supersedes the version issued on 2025-09-14 and
reflects two additional ergonomic chairs and updated payment terms.`;

const texts = (document: string, quote: string) =>
  findEvidence(document, quote).map((match) => match.text);

describe("findEvidence: quotes that are in the document", () => {
  it("returns the exact passage and its position", () => {
    const [match] = findEvidence(revisedInvoice, "Total Due: $6,126.45");
    expect(match?.text).toBe("Total Due: $6,126.45");
    expect(revisedInvoice.slice(match?.start, match?.end)).toBe(match?.text);
  });

  it("matches across a line wrap and returns the document's text, not the quote", () => {
    expect(texts(lease, "twenty-four (24) months, commencing on March 1, 2025")).toEqual([
      "twenty-four (24)\nmonths, commencing on March 1, 2025",
    ]);
  });

  it("treats any run of whitespace as equal, in both directions", () => {
    expect(texts("Total   Due:\t $10", "Total Due: $10")).toEqual(["Total   Due:\t $10"]);
    expect(texts("Total Due: $10", "Total\n\nDue:   $10")).toEqual(["Total Due: $10"]);
  });

  it("ignores whitespace around the quote", () => {
    expect(texts(lease, "  monthly rent of $2,350.00 \n")).toEqual(["monthly rent of $2,350.00"]);
  });

  it("returns every occurrence", () => {
    expect(texts(revisedInvoice, "2025-09-14")).toHaveLength(2);
    expect(texts(revisedInvoice, "Issue Date: 2025-09-14")).toHaveLength(1);
  });

  it("returns overlapping occurrences", () => {
    expect(findEvidence("no no no", "no no").map((m) => m.start)).toEqual([0, 3]);
  });

  it("allows punctuation right after the passage", () => {
    expect(texts("declined to 4.2%, down", "declined to 4.2%")).toHaveLength(1);
    expect(texts("supply through at least 2027.", "through at least 2027")).toHaveLength(1);
    expect(texts("the Eastport-Harborview Submarket", "Eastport")).toHaveLength(1);
  });
});

describe("findEvidence: quotes that are rejected", () => {
  it.each([
    ["an invented quote", "monthly rent of $2,450.00"],
    ["different case", "Monthly Rent of $2,350.00"],
    ["different punctuation", "monthly rent of $2350.00"],
    ["a paraphrase", "the monthly rent is $2,350.00"],
    ["two real fragments joined together", "twenty-four (24) months, due on"],
    ["whitespace removed", "monthlyrent of $2,350.00"],
    ["whitespace added", "monthly rent of $ 2,350.00"],
    ["an empty quote", ""],
    ["a blank quote", " \n "],
  ])("rejects %s", (_name, quote) => {
    expect(findEvidence(lease, quote)).toEqual([]);
  });
});

describe("findEvidence: a quote may not cut a word or number in half", () => {
  it.each([
    ["cut after a digit", "Total Due: $5,230.29", "Total Due: $5,230.2"],
    ["cut before the decimals", "Total Due: $5,230.29", "Total Due: $5,230"],
    ["cut after the decimal point", "Total Due: $5,230.29", "Total Due: $5,230."],
    ["cut at a thousands separator", "rent of $2,350.00", "rent of $2"],
    ["starting inside a number", "Total Due: $5,230.29", "230.29"],
    ["dropping a minus sign", "growth of -4.2% this year", "4.2% this year"],
    ["cut inside a word", "Harborview Residential LP", "Harbor"],
    ["starting inside a word", "Harborview Residential LP", "view Residential"],
  ])("rejects a quote %s", (_name, document, quote) => {
    expect(findEvidence(document, quote)).toEqual([]);
  });

  it("still finds a whole occurrence after a partial one", () => {
    expect(findEvidence("$20 and $2", "$2").map((m) => m.start)).toEqual([8]);
  });
});
