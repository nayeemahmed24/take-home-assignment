import type { ApiError } from "@docreview/contracts";
import type { ErrorRequestHandler } from "express";
import multer from "multer";

type Code = ApiError["error"]["code"];

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: Code,
    message: string,
  ) {
    super(message);
  }
}

export const invalidRequest = (message: string) => new HttpError(400, "invalid_request", message);
export const notFound = (what: string) => new HttpError(404, "not_found", `${what} not found`);

const body = (code: Code, message: string): ApiError => ({ error: { code, message } });

/** Body parsers report client mistakes as errors carrying a 4xx status. */
const isClientError = (error: unknown): error is Error & { status: number } =>
  error instanceof Error &&
  "status" in error &&
  typeof error.status === "number" &&
  error.status >= 400 &&
  error.status < 500;

export const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);

  if (error instanceof HttpError) {
    res.status(error.status).json(body(error.code, error.message));
  } else if (error instanceof multer.MulterError) {
    const message =
      error.code === "LIMIT_FILE_SIZE" ? "The file is larger than 10 MB" : error.message;
    res.status(400).json(body("invalid_request", message));
  } else if (isClientError(error)) {
    res.status(error.status).json(body("invalid_request", error.message));
  } else {
    // Details stay in the log, not in the response.
    console.error(error);
    res.status(500).json(body("internal", "Something went wrong"));
  }
};
