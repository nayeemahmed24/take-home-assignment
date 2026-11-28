import type { FieldType } from "@docreview/contracts";
import { findEvidence } from "./evidence.js";

export type ValueCheck = { ok: true; value: string } | { ok: false; reason: string };

type NumericType = "money" | "number" | "percent";

// Numbers

const AMOUNT = String.raw`(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?`;
const PERCENT_SIGN = String.raw`(?:\s?(%|percent\b))?`;

// A whole value from the model: sign, currency, digits, percent sign.
const CLAIMED_NUMBER = new RegExp(
  String.raw`^(-)?\s?([$€£])?\s?(-)?${AMOUNT}\s?(%|percent)?$`,
  "iu",
);

// Numbers inside a passage. Digits that belong to a code such as "SD-400",
// "Q3" or "1br" do not count.
const NUMBERS_IN_TEXT = new RegExp(
  String.raw`(?<![\p{L}\p{N}.,])(?<![\p{L}\p{N}]-)(-)?([$€£])?(-)?${AMOUNT}(?![\p{L}\p{N}]|[.,]\d)${PERCENT_SIGN}`,
  "giu",
);

/** The canonical text of a number, so equal amounts are equal strings. */
function canonicalNumber(type: NumericType, match: RegExpMatchArray): string {
  const [, sign, , innerSign, integer = "", fraction = ""] = match;
  const whole = integer.replaceAll(",", "").replace(/^0+(?=\d)/, "");
  let decimals = fraction.slice(1).replace(/0+$/, "");
  if (type === "money") decimals = decimals.padEnd(2, "0");
  const digits = decimals ? `${whole}.${decimals}` : whole;
  const negative = Boolean(sign ?? innerSign) && /[1-9]/.test(digits);
  return negative ? `-${digits}` : digits;
}

function parseNumber(type: NumericType, claimed: string): string | null {
  const match = CLAIMED_NUMBER.exec(claimed.trim());
  if (!match) return null;
  const [, sign, currency, innerSign, , , percent] = match;
  if (sign && innerSign) return null;
  if (currency && type !== "money") return null;
  if (percent && type !== "percent") return null;
  return canonicalNumber(type, match);
}

function numbersIn(type: NumericType, text: string): string[] {
  return [...text.matchAll(NUMBERS_IN_TEXT)]
    .filter((match) => type !== "percent" || match[6] !== undefined)
    .map((match) => canonicalNumber(type, match));
}

// Dates

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH =
  "(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)\\.?";
const DAY = String.raw`(\d{1,2})(?:st|nd|rd|th)?`;
// Not glued to a word, a number or a hyphenated code.
const START = String.raw`(?<![\p{L}\p{N}])(?<![\p{L}\p{N}]-)`;
const END = String.raw`(?![\p{L}\p{N}]|-[\p{L}\p{N}])`;

const dateRegex = (body: string) => new RegExp(`${START}${body}${END}`, "giu");

const ISO_DATE = dateRegex(String.raw`(\d{4})-(\d{2})-(\d{2})`);
const MONTH_FIRST = dateRegex(String.raw`${MONTH}\s+${DAY},?\s+(\d{4})`);
const DAY_FIRST = dateRegex(String.raw`${DAY}\s+(?:of\s+)?${MONTH},?\s+(\d{4})`);
const SLASHED = dateRegex(String.raw`(\d{1,2})\/(\d{1,2})\/(\d{4})`);

const monthNumber = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

function isoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  const real = date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return real ? date.toISOString().slice(0, 10) : null;
}

interface FoundDate {
  iso: string;
  text: string;
}

function datesIn(text: string): FoundDate[] {
  const found: FoundDate[] = [];
  const add = (source: string, year: number, month: number, day: number) => {
    const iso = isoDate(year, month, day);
    if (iso) found.push({ iso, text: source });
  };

  for (const [source, y, m, d] of text.matchAll(ISO_DATE)) add(source, +y!, +m!, +d!);
  for (const [source, m, d, y] of text.matchAll(MONTH_FIRST)) add(source, +y!, monthNumber(m!), +d!);
  for (const [source, d, m, y] of text.matchAll(DAY_FIRST)) add(source, +y!, monthNumber(m!), +d!);
  for (const [source, a, b, y] of text.matchAll(SLASHED)) {
    const [first, second] = [+a!, +b!];
    // 3/4/2025 could be March or April. Only unambiguous orders count.
    if (first <= 12 && second <= 12 && first !== second) continue;
    if (first <= 12) add(source, +y!, first, second);
    else add(source, +y!, second, first);
  }
  return found;
}

/** Accepts the claimed value only if the whole of it is one date. */
function parseDate(claimed: string): string | null {
  const trimmed = claimed.trim();
  return datesIn(trimmed).find((date) => date.text === trimmed)?.iso ?? null;
}

// Strings

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();

/** The passage of the evidence that spells the value, ignoring case. */
function findString(claimed: string, evidence: string): string | null {
  const lower = evidence.toLowerCase();
  // A few characters change length when lowercased, which would shift positions.
  const sameLength = lower.length === evidence.length;
  const [match] = sameLength
    ? findEvidence(lower, claimed.toLowerCase())
    : findEvidence(evidence, claimed);
  return match ? collapse(evidence.slice(match.start, match.end)) : null;
}

/**
 * Turns the model's value into its stored form, and confirms the quoted
 * evidence actually says it. A real quote with an invented value fails here.
 */
export function checkValue(type: FieldType, claimed: string, evidence: string): ValueCheck {
  const invalid: ValueCheck = { ok: false, reason: `The value is not a valid ${type} value` };
  const unsupported: ValueCheck = { ok: false, reason: "The quote does not contain this value" };

  if (type === "string") {
    if (collapse(claimed) === "") return invalid;
    const stored = findString(claimed, evidence);
    return stored === null ? unsupported : { ok: true, value: stored };
  }

  if (type === "date") {
    const value = parseDate(claimed);
    if (value === null) return invalid;
    return datesIn(evidence).some((d) => d.iso === value) ? { ok: true, value } : unsupported;
  }

  const value = parseNumber(type, claimed);
  if (value === null) return invalid;
  return numbersIn(type, evidence).includes(value) ? { ok: true, value } : unsupported;
}
