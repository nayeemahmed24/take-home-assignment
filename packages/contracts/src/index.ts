export const DOCUMENT_TYPES = ["invoice", "lease", "market_report"] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const VERSION_STATUSES = ["queued", "extracting", "extracted", "failed"] as const;
export type VersionStatus = (typeof VERSION_STATUSES)[number];
