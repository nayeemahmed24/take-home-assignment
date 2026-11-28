import { FIELD_VALUE_SCHEMAS, type FieldType } from "@docreview/contracts";
import { describe, expect, it } from "vitest";
import { checkValue } from "./values.js";

const value = (type: FieldType, claimed: string, evidence: string) => {
  const result = checkValue(type, claimed, evidence);
  return result.ok ? result.value : null;
};

describe("checkValue: money", () => {
  const total = "Total Due: $5,230.29";

  it.each(["5230.29", "5,230.29", "$5,230.29", " $5230.29 "])(
    "stores %j in the canonical form",
    (claimed) => {
      expect(value("money", claimed, total)).toBe("5230.29");
    },
  );

  it("always keeps two decimals, so the same amount compares equal", () => {
    expect(value("money", "2350", "rent of $2,350.00")).toBe("2350.00");
    expect(value("money", "1985.0", "reached $1,985 per month")).toBe("1985.00");
  });

  it.each([
    ["swapped digits", "5203.29"],
    ["a rounded amount", "5230"],
    ["a shifted decimal point", "523.029"],
    ["words", "five thousand"],
    ["a badly grouped number", "52,30.29"],
  ])("rejects %s", (_name, claimed) => {
    expect(value("money", claimed, total)).toBeNull();
  });

  it("does not take digits out of a code or a date", () => {
    expect(value("money", "2025", "Invoice Number: INV-2025-0847")).toBeNull();
    expect(value("money", "400", "model SD-400")).toBeNull();
    expect(value("money", "1", "rent for a 1br unit")).toBeNull();
  });

  it("keeps the sign", () => {
    expect(value("money", "-10", "adjustment of -$10.00")).toBe("-10.00");
    expect(value("money", "10", "adjustment of -$10.00")).toBeNull();
  });
});

describe("checkValue: percent", () => {
  const vacancy = "vacancy rate declined to 4.2%, down from\n4.9% in the prior quarter";

  it("accepts the number with or without the sign, and stores it without", () => {
    expect(value("percent", "4.2%", vacancy)).toBe("4.2");
    expect(value("percent", "4.2", vacancy)).toBe("4.2");
    expect(value("percent", "3.80", "an increase of 3.8 percent")).toBe("3.8");
  });

  it("needs a number that the quote shows as a percentage", () => {
    expect(value("percent", "3", "through the third quarter, Q3 3 projects")).toBeNull();
    expect(value("percent", "5.0", vacancy)).toBeNull();
  });
});

describe("checkValue: number", () => {
  it("finds digits written beside words", () => {
    expect(value("number", "24", "shall be twenty-four (24)\nmonths")).toBe("24");
  });

  it("rejects units in the value, and numbers written only in words", () => {
    expect(value("number", "24 months", "twenty-four (24) months")).toBeNull();
    expect(value("number", "24", "twenty-four months")).toBeNull();
  });
});

describe("checkValue: date", () => {
  it.each([
    ["2025-09-14", "Issue Date: 2025-09-14"],
    ["2025-03-01", "commencing on March 1, 2025 and ending"],
    ["2025-03-01", "commencing on 1st of March 2025"],
    ["2025-09-14", "dated Sept. 14th, 2025"],
    ["2025-09-14", "dated 9/14/2025"],
    ["2025-09-14", "dated 14/09/2025"],
  ])("finds %s in %j", (iso, evidence) => {
    expect(value("date", iso, evidence)).toBe(iso);
  });

  it("converts a written date from the model to ISO form", () => {
    expect(value("date", "March 1, 2025", "commencing on March 1, 2025")).toBe("2025-03-01");
  });

  it.each([
    ["another date", "2025-03-02", "commencing on March 1, 2025"],
    ["an impossible date", "2025-02-30", "on February 30, 2025"],
    ["an ambiguous numeric date", "2025-03-04", "dated 3/4/2025"],
    ["a date with no year in the quote", "2025-03-01", "commencing on March 1"],
    ["part of a code", "2025-09-14", "REF-2025-09-14-A"],
    ["free text", "next March", "commencing on March 1, 2025"],
  ])("rejects %s", (_name, claimed, evidence) => {
    expect(value("date", claimed, evidence)).toBeNull();
  });
});

describe("checkValue: string", () => {
  it("stores the document's own characters", () => {
    expect(value("string", "meridian office supplies llc", "MERIDIAN OFFICE SUPPLIES LLC")).toBe(
      "MERIDIAN OFFICE SUPPLIES LLC",
    );
    expect(value("string", "Dana Okafor", 'and Dana\nOkafor ("Tenant")')).toBe("Dana Okafor");
  });

  it.each([
    ["a name that is not in the quote", "Dana Okafor", "Harborview Residential LP"],
    ["part of a word", "Dana Oka", "Dana Okafor"],
    ["a blank value", "  ", "Dana Okafor"],
  ])("rejects %s", (_name, claimed, evidence) => {
    expect(value("string", claimed, evidence)).toBeNull();
  });
});

describe("checkValue: results", () => {
  it("explains a rejection", () => {
    expect(checkValue("money", "abc", "$1")).toEqual({
      ok: false,
      reason: "The value is not a valid money value",
    });
    expect(checkValue("money", "2", "$1")).toEqual({
      ok: false,
      reason: "The quote does not contain this value",
    });
  });

  it("only produces values the shared schemas accept", () => {
    const samples: [FieldType, string, string][] = [
      ["string", "Q3 2025", "Reporting Period: Q3 2025"],
      ["date", "March 1, 2025", "on March 1, 2025"],
      ["money", "$1,985", "$1,985"],
      ["number", "024", "(24)"],
      ["percent", "4.20%", "4.2%"],
    ];
    for (const [type, claimed, evidence] of samples) {
      const canonical = value(type, claimed, evidence);
      expect(FIELD_VALUE_SCHEMAS[type].safeParse(canonical).success, `${type} ${claimed}`).toBe(true);
    }
  });
});
