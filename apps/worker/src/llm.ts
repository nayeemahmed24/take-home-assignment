import type { DocumentType } from "@docreview/contracts";

export interface ExtractionPrompt {
  documentType: DocumentType;
  text: string;
}

/**
 * The model behind one interface, so tests can replace it. `extract` returns
 * the raw response; nothing in it is trusted yet.
 */
export interface Llm {
  model: string;
  extract(prompt: string, request: ExtractionPrompt, signal: AbortSignal): Promise<string>;
}
