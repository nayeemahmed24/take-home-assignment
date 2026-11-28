export const EXTRACTION_QUEUE = "extraction";

/** The job carries only the id. Everything else is read from Postgres. */
export interface ExtractionJob {
  versionId: string;
}
