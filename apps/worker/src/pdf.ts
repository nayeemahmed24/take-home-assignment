import { extractText, getDocumentProxy } from "unpdf";
import { ExtractionError } from "./errors.js";

// Postgres text cannot hold NUL characters.
export const withoutNul = (text: string) => text.replaceAll("\u0000", "");

/** The text of every page. This exact text is what evidence is checked against. */
export async function parsePdf(file: Uint8Array): Promise<string> {
  let pages: string[];
  try {
    // pdf.js takes ownership of the buffer it is given, so pass a copy.
    const pdf = await getDocumentProxy(new Uint8Array(file));
    ({ text: pages } = await extractText(pdf, { mergePages: false }));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ExtractionError(`The PDF could not be read: ${detail}`, { retryable: false });
  }

  const text = withoutNul(pages.join("\n\n"));
  if (text.trim() === "") {
    throw new ExtractionError("The PDF has no extractable text (a scan needs OCR)", {
      retryable: false,
    });
  }
  return text;
}
