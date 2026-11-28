import { z } from "zod";

/**
 * What the model returns. Nothing here is trusted: `core` checks each quote
 * against the parsed text before a value is stored.
 */
export const extractionCandidateSchema = z.object({
  field: z.string(),
  value: z.string().nullable(),
  quote: z.string().nullable(),
  /** Why the field could not be found, when value is null. */
  reason: z.string().nullable(),
});
export type ExtractionCandidate = z.infer<typeof extractionCandidateSchema>;

export const extractionOutputSchema = z.object({
  fields: z.array(extractionCandidateSchema),
});
export type ExtractionOutput = z.infer<typeof extractionOutputSchema>;
