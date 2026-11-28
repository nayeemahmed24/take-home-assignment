import type { DocumentList, DocumentType, VersionStatus } from "@docreview/contracts";

export type DocumentRow = DocumentList["documents"][number];

export const TYPE_LABELS: Record<DocumentType, string> = {
  invoice: "Invoice",
  lease: "Lease",
  market_report: "Market report",
};

export const STATUS_LABELS: Record<VersionStatus, string> = {
  queued: "Queued",
  extracting: "Extracting…",
  extracted: "Extracted",
  failed: "Failed",
};

const isWorking = (status: VersionStatus) => status === "queued" || status === "extracting";

/** Polling is only worth it while something can change by itself. */
export const needsPolling = (list: DocumentList) =>
  list.documents.some((document) => isWorking(document.status));

/** What a reviewer has to do about a document, if anything. */
export type Attention = "failed" | "review" | "working" | "done";

export function attentionOf({ status, progress }: DocumentRow): Attention {
  if (status === "failed") return "failed";
  if (isWorking(status)) return "working";
  return progress.pending > 0 ? "review" : "done";
}

export function summarize(documents: readonly DocumentRow[]) {
  const count = (attention: Attention) =>
    documents.filter((document) => attentionOf(document) === attention).length;
  return {
    failed: count("failed"),
    review: count("review"),
    working: count("working"),
    done: count("done"),
    pendingValues: documents.reduce(
      (sum, d) => sum + (d.status === "extracted" ? d.progress.pending : 0),
      0,
    ),
  };
}

export const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** The reviewed part of the progress, leaving out empty buckets. */
export function reviewedBreakdown({ progress }: DocumentRow): string {
  return [
    [progress.approved, "approved"],
    [progress.corrected, "corrected"],
    [progress.carriedOver, "carried over"],
  ]
    .filter(([n]) => Number(n) > 0)
    .map(([n, label]) => `${n} ${label}`)
    .join(" · ");
}
