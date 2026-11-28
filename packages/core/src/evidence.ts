/** Where a quote occurs in a document's parsed text. */
export interface EvidenceMatch {
  start: number;
  /** One past the last character. */
  end: number;
  /** The document's own characters, which is what gets stored as evidence. */
  text: string;
}

/**
 * Replaces each run of whitespace with one space, remembering where every
 * remaining character came from.
 */
function collapseWhitespace(text: string): { collapsed: string; origin: number[] } {
  let collapsed = "";
  const origin: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i);
    const isSpace = /\s/.test(char);
    if (isSpace && collapsed.endsWith(" ")) continue;
    collapsed += isSpace ? " " : char;
    origin.push(i);
  }
  return { collapsed, origin };
}

const isWordChar = (char: string) => /[\p{L}\p{N}]/u.test(char);
const isDigit = (char: string) => /\p{Nd}/u.test(char);
const isNumberSeparator = (char: string) => char === "." || char === ",";

/**
 * True if cutting the text just before `at` would split a word or a number,
 * or separate a number from its minus sign. Such a cut changes the meaning:
 * "$5,230.2" is not a passage of "$5,230.29".
 */
function splitsToken(text: string, at: number): boolean {
  const before = text.charAt(at - 2);
  const left = text.charAt(at - 1);
  const right = text.charAt(at);
  const after = text.charAt(at + 1);

  if (isWordChar(left) && isWordChar(right)) return true;
  if (isDigit(left) && isNumberSeparator(right) && isDigit(after)) return true;
  if (isDigit(before) && isNumberSeparator(left) && isDigit(right)) return true;
  // A hyphen after a letter or digit joins words; otherwise it is a minus sign.
  return left === "-" && isDigit(right) && !isWordChar(before);
}

/**
 * Finds every place the quote appears verbatim. Case and punctuation are
 * strict; only the amount and kind of whitespace may differ. An empty result
 * means the quote is not evidence from this document.
 */
export function findEvidence(documentText: string, quote: string): EvidenceMatch[] {
  const needle = collapseWhitespace(quote).collapsed.trim();
  if (needle === "") return [];

  const { collapsed, origin } = collapseWhitespace(documentText);
  const matches: EvidenceMatch[] = [];

  for (let at = collapsed.indexOf(needle); at !== -1; at = collapsed.indexOf(needle, at + 1)) {
    const start = origin[at];
    const last = origin[at + needle.length - 1];
    if (start === undefined || last === undefined) continue;
    const end = last + 1;
    if (splitsToken(documentText, start) || splitsToken(documentText, end)) continue;
    matches.push({ start, end, text: documentText.slice(start, end) });
  }

  return matches;
}
