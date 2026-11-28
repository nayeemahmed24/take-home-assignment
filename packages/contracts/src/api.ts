import { z } from "zod";
import { documentTypeSchema, versionStatusSchema } from "./documents.js";
import { fieldTypeSchema } from "./fields.js";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

const id = z.string().min(1);
const versionNo = z.int().positive();
const timestamp = z.iso.datetime();
const count = z.int().nonnegative();

// Requests

/** Text fields of the multipart upload. The file is validated separately. */
export const uploadDocumentSchema = z.strictObject({
  type: documentTypeSchema,
  title: z.string().trim().min(1).max(200).optional(),
});
export type UploadDocument = z.infer<typeof uploadDocumentSchema>;

const note = z.string().trim().max(2000).optional();

/**
 * Body of POST /values/:id/review. A corrected value must also match the
 * field type, which the server checks once it has loaded the field.
 */
export const reviewRequestSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("approve"), note }),
  z.strictObject({ action: z.literal("correct"), value: z.string().trim().min(1), note }),
]);
export type ReviewRequest = z.infer<typeof reviewRequestSchema>;

// Responses

export const reviewSchema = z.object({
  id: z.int().positive(),
  action: z.enum(["approved", "corrected"]),
  correctedValue: z.string().nullable(),
  note: z.string().nullable(),
  /** Set when this review was copied from an earlier version. */
  carriedFromReviewId: z.int().positive().nullable(),
  createdAt: timestamp,
});
export type Review = z.infer<typeof reviewSchema>;

/** Exclusive buckets: every value is in exactly one. */
export const REVIEW_STATES = ["pending", "approved", "corrected", "carried_over"] as const;
export const reviewStateSchema = z.enum(REVIEW_STATES);
export type ReviewState = z.infer<typeof reviewStateSchema>;

const extracted = {
  value: z.string().nullable(),
  evidence: z.string().nullable(),
  gapReason: z.string().nullable(),
};

/** A value has evidence, or it is a gap with a reason. Same rule as the database. */
const isValueOrGap = (v: {
  value: string | null;
  evidence: string | null;
  gapReason: string | null;
}) =>
  v.value === null
    ? v.evidence === null && v.gapReason !== null
    : v.evidence !== null && v.gapReason === null;

export const previousValueSchema = z
  .object({ versionNo, ...extracted, review: reviewSchema.nullable() })
  .refine(isValueOrGap, "A value needs evidence; a gap needs a reason");
export type PreviousValue = z.infer<typeof previousValueSchema>;

export const extractedValueSchema = z
  .object({
    id,
    field: z.string(),
    fieldType: fieldTypeSchema,
    ...extracted,
    /** The corrected value if there is one, otherwise the extracted value. */
    effectiveValue: z.string().nullable(),
    reviewState: reviewStateSchema,
    /** Oldest first. The last one is in force. */
    reviews: z.array(reviewSchema),
    /** The same field in the version this one was compared with. */
    previous: previousValueSchema.nullable(),
  })
  .refine(isValueOrGap, "A value needs evidence; a gap needs a reason");
export type ExtractedValue = z.infer<typeof extractedValueSchema>;

export const progressSchema = z.object({
  version: versionNo,
  pending: count,
  approved: count,
  corrected: count,
  carriedOver: count,
  total: count,
});
export type Progress = z.infer<typeof progressSchema>;

/** GET /documents/:id/versions/:n */
export const versionDetailSchema = z.object({
  documentId: id,
  version: versionNo,
  status: versionStatusSchema,
  error: z.string().nullable(),
  createdAt: timestamp,
  /** True only for the newest extracted version. */
  reviewable: z.boolean(),
  /** Empty until the status is `extracted`. */
  values: z.array(extractedValueSchema),
});
export type VersionDetail = z.infer<typeof versionDetailSchema>;

/** GET /documents/:id: the current (newest) version. */
export const documentDetailSchema = versionDetailSchema.omit({ documentId: true }).extend({
  id,
  type: documentTypeSchema,
  title: z.string(),
  latestExtractedVersion: versionNo.nullable(),
});
export type DocumentDetail = z.infer<typeof documentDetailSchema>;

/** GET /documents */
export const documentListSchema = z.object({
  documents: z.array(
    z.object({
      id,
      type: documentTypeSchema,
      title: z.string(),
      version: versionNo,
      status: versionStatusSchema,
      error: z.string().nullable(),
      progress: progressSchema,
    }),
  ),
});
export type DocumentList = z.infer<typeof documentListSchema>;

/** Answer to an upload, a new version or a retry. */
export const versionAcceptedSchema = z.object({
  id,
  version: versionNo,
  status: versionStatusSchema,
});
export type VersionAccepted = z.infer<typeof versionAcceptedSchema>;

export const ERROR_CODES = ["invalid_request", "not_found", "version_superseded", "internal"] as const;

export const apiErrorSchema = z.object({
  error: z.object({ code: z.enum(ERROR_CODES), message: z.string() }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;
