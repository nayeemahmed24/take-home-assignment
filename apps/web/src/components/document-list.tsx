"use client";

import Link from "next/link";
import { useState } from "react";
import { listDocuments, retryVersion } from "../lib/api";
import { isInProgress } from "../lib/steps";
import {
  STATUS_LABELS,
  TYPE_LABELS,
  attentionOf,
  needsPolling,
  plural,
  reviewedBreakdown,
  summarize,
  type DocumentRow,
} from "../lib/summary";
import { usePolling } from "../lib/use-polling";
import { Stepper } from "./stepper";
import { UploadForm } from "./upload-form";

function Review({ document }: { document: DocumentRow }) {
  const attention = attentionOf(document);
  if (attention === "working") return <span className="muted">Waiting for values</span>;
  if (attention === "failed") return <span className="muted">No values</span>;

  const reviewed = reviewedBreakdown(document);
  return (
    <>
      {attention === "review" ? (
        <strong className="badge review">{plural(document.progress.pending, "value")} to review</strong>
      ) : (
        <strong className="badge done">All {document.progress.total} reviewed</strong>
      )}
      {reviewed && <div className="muted">{reviewed}</div>}
    </>
  );
}

function Row({ document, onRetried }: { document: DocumentRow; onRetried: () => void }) {
  const [problem, setProblem] = useState<string | null>(null);

  async function retry() {
    setProblem(null);
    try {
      await retryVersion(document.id, document.version);
      onRetried();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Retry failed");
    }
  }

  return (
    <tr className={attentionOf(document)}>
      <td>
        <Link className="title" href={`/documents/${encodeURIComponent(document.id)}`}>
          {document.title}
        </Link>
        <div className="muted">{TYPE_LABELS[document.type]}</div>
      </td>
      <td>v{document.version}</td>
      <td>
        {isInProgress(document.status) ? (
          <Stepper status={document.status} error={document.error} compact />
        ) : (
          <span className={`badge ${document.status}`}>{STATUS_LABELS[document.status]}</span>
        )}
        {document.error && (
          // A queued version with an error is waiting for its next attempt.
          <div className="error-text">
            {document.status === "queued" ? `Will retry: ${document.error}` : document.error}
          </div>
        )}
        {document.status === "failed" && (
          <button type="button" className="secondary" onClick={retry}>
            Retry
          </button>
        )}
        {problem && <div className="error-text" role="alert">{problem}</div>}
      </td>
      <td>
        <Review document={document} />
      </td>
    </tr>
  );
}

function Summary({ documents }: { documents: DocumentRow[] }) {
  const { review, failed, working, pendingValues } = summarize(documents);
  const parts = [
    review > 0 && `${plural(pendingValues, "value")} to review in ${plural(review, "document")}`,
    failed > 0 && `${failed} failed`,
    working > 0 && `${working} being extracted`,
  ].filter(Boolean);

  return (
    <p className={`summary ${review + failed > 0 ? "attention" : ""}`} role="status">
      {parts.length > 0 ? parts.join(" · ") : "Nothing needs your attention."}
    </p>
  );
}

export function DocumentList() {
  const { data, error, refresh } = usePolling(listDocuments, needsPolling);

  return (
    <>
      {data && <Summary documents={data.documents} />}
      {error && (
        <p className="message error" role="alert">
          {error}. Retrying…
        </p>
      )}
      <section className="card">
        <div className="card-head">
          <h2>Documents</h2>
          <button type="button" className="secondary" onClick={refresh}>
            Refresh
          </button>
        </div>
        {!data ? (
          <p className="muted">Loading…</p>
        ) : data.documents.length === 0 ? (
          <p className="muted">No documents yet. Upload one below.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Document</th>
                <th>Version</th>
                <th>Status</th>
                <th>Review</th>
              </tr>
            </thead>
            <tbody>
              {data.documents.map((document) => (
                <Row key={document.id} document={document} onRetried={refresh} />
              ))}
            </tbody>
          </table>
        )}
      </section>
      <UploadForm documents={data?.documents ?? []} onUploaded={refresh} />
    </>
  );
}
