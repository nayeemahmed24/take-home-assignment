import { MAX_UPLOAD_BYTES } from "@docreview/contracts";
import type { Request, Response } from "express";
import multer from "multer";
import { invalidRequest } from "./errors.js";

const parser = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5, fieldSize: 10_000 },
}).single("file");

export interface Upload {
  file: Buffer;
  filename: string;
  /** The text fields, still unvalidated. */
  fields: Record<string, unknown>;
}

const SAFE_FILENAME = /^[\w\-. ]+\.pdf$/i;

function sanitizeFilename(raw: string): string {
  const basename = raw.replace(/^.*[\\/]/, "");
  return SAFE_FILENAME.test(basename) ? basename : "upload.pdf";
}

/**
 * True when the first bytes are a PDF header (%PDF-N.N). The spec requires
 * this within the first 1024 bytes; we enforce it at byte 0 so an attacker
 * cannot smuggle a different format with an embedded %PDF- further in.
 */
function hasPdfSignature(buffer: Buffer): boolean {
  return buffer.length >= 5 && buffer[0] === 0x25 /* % */
    && buffer[1] === 0x50 /* P */ && buffer[2] === 0x44 /* D */
    && buffer[3] === 0x46 /* F */ && buffer[4] === 0x2d /* - */;
}

const DANGEROUS_PATTERNS = [
  /\/JavaScript\b/i,
  /\/JS\b/,
  /\/OpenAction\b/i,
  /\/AA\b/,
  /\/Launch\b/i,
  /\/SubmitForm\b/i,
  /\/ImportData\b/i,
  /\/RichMedia\b/i,
];

function containsDangerousContent(buffer: Buffer): string | null {
  const head = buffer.subarray(0, Math.min(buffer.length, 65_536)).toString("latin1");
  for (const pattern of DANGEROUS_PATTERNS) {
    if (pattern.test(head)) return `PDF contains a forbidden feature: ${pattern.source}`;
  }
  return null;
}

/**
 * Reads a multipart request with one PDF. The file signature must start at
 * byte 0, and the first 64 KB are scanned for dangerous PDF features
 * (JavaScript, auto-actions, embedded launches) that could attack downstream
 * parsers.
 */
export async function readPdfUpload(req: Request, res: Response): Promise<Upload> {
  if (!req.is("multipart/form-data")) throw invalidRequest("Send multipart/form-data");

  await new Promise<void>((resolve, reject) => {
    parser(req, res, (error: unknown) => {
      if (!error) resolve();
      else if (error instanceof multer.MulterError) reject(error);
      else reject(invalidRequest("The upload could not be read"));
    });
  });

  const { file } = req;
  if (!file) throw invalidRequest('Attach the PDF as the "file" field');
  if (!hasPdfSignature(file.buffer)) {
    throw invalidRequest("The file is not a PDF");
  }
  const danger = containsDangerousContent(file.buffer);
  if (danger) throw invalidRequest(danger);

  return {
    file: file.buffer,
    filename: sanitizeFilename(file.originalname),
    fields: { ...req.body },
  };
}
