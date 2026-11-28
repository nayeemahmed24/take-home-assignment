import { z } from "zod";

export const DOCUMENT_TYPES = ["invoice", "lease", "market_report"] as const;
export const documentTypeSchema = z.enum(DOCUMENT_TYPES);
export type DocumentType = z.infer<typeof documentTypeSchema>;

export const VERSION_STATUSES = ["queued", "extracting", "extracted", "failed"] as const;
export const versionStatusSchema = z.enum(VERSION_STATUSES);
export type VersionStatus = z.infer<typeof versionStatusSchema>;
