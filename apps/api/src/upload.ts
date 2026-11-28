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

/**
 * Reads a multipart request with one PDF. Only the file signature is checked
 * here; a damaged PDF is accepted and shows up as a failed extraction.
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
  if (!file.buffer.subarray(0, 1024).includes("%PDF-")) {
    throw invalidRequest("The file is not a PDF");
  }
  return { file: file.buffer, filename: file.originalname, fields: { ...req.body } };
}
