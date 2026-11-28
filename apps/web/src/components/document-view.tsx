"use client";

import { MAX_UPLOAD_BYTES, type DocumentDetail, type VersionDetail } from "@docreview/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState, type FormEvent } from "react";
import { getDocument, getVersion, retryVersion, uploadVersion } from "../lib/api";
import { groupValues } from "../lib/review";
import { isInProgress } from "../lib/steps";
import { STATUS_LABELS, TYPE_LABELS, plural } from "../lib/summary";
import { usePolling } from "../lib/use-polling";
import { Stepper } from "./stepper";
import { ValueCard } from "./value-card";

interface Data {
  document: DocumentDetail;
  /** The version on screen, which may be older than the current one. */
  shown: Omit<VersionDetail, "documentId">;
}

const working = (status: string) => status === "queued" || status === "extracting";
const isActive = ({ document, shown }: Data) => working(document.status) || working(shown.status);

const versionHref = (id: string, version: number) =>
  `/documents/${encodeURIComponent(id)}?version=${version}`;

function Versions({ document, shown }: Data) {
  if (document.version < 2) return null;
  return (
    <nav className="versions" aria-label="Versions">
      {Array.from({ length: document.version }, (_, i) => i + 1).map((n) => (
        <Link
          key={n}
          href={versionHref(document.id, n)}
          aria-current={n === shown.version ? "page" : undefined}
        >
          v{n}
          {n === document.version ? " (newest)" : ""}
        </Link>
      ))}
    </nav>
  );
}

function NewVersion({ documentId, onUploaded }: { documentId: string; onUploaded: (n: number) => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) return setProblem("Choose a PDF file");
    if (file.size > MAX_UPLOAD_BYTES) return setProblem("The file is larger than 10 MB");

    setBusy(true);
    setProblem(null);
    try {
      const accepted = await uploadVersion(documentId, form);
      element.reset();
      onUploaded(accepted.version);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>Upload a new version</h2>
      <form className="upload new-version" onSubmit={submit}>
        <label>
          Revised PDF
          <input name="file" type="file" accept="application/pdf,.pdf" />
        </label>
        <button type="submit" disabled={busy}>
          {busy ? "Uploading…" : "Upload new version"}
        </button>
      </form>
      {problem && (
        <p className="message error" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

/** Says what state the version on screen is in, and where to go if there is a better one. */
function Notice({ data, refresh }: { data: Data; refresh: () => void }) {
  const { document, shown } = data;
  const [problem, setProblem] = useState<string | null>(null);
  const latest = document.latestExtractedVersion;
  const { pending } = groupValues(shown.values);

  const elsewhere = latest !== null && latest !== shown.version && (
    <>
      {" "}
      <Link href={versionHref(document.id, latest)}>
        {shown.version < latest ? `Go to v${latest}` : `Review v${latest} meanwhile`}
      </Link>
    </>
  );

  async function retry() {
    setProblem(null);
    try {
      await retryVersion(document.id, shown.version);
      refresh();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Retry failed");
    }
  }

  if (working(shown.status)) {
    return (
      <p className="notice working" role="status">
        Version {shown.version}: {STATUS_LABELS[shown.status]}
        {shown.error && ` Will retry: ${shown.error}`}
        {elsewhere}
      </p>
    );
  }
  if (shown.status === "failed") {
    return (
      <div className="notice failed" role="alert">
        Version {shown.version} failed: {shown.error}{" "}
        <button type="button" onClick={retry}>
          Retry
        </button>
        {elsewhere}
        {problem && <div>{problem}</div>}
      </div>
    );
  }
  if (!shown.reviewable) {
    return (
      <p className="notice history" role="status">
        Version {shown.version} is read-only history.{elsewhere}
      </p>
    );
  }
  return (
    <p className={`notice ${pending.length > 0 ? "review" : "done"}`} role="status">
      {pending.length > 0
        ? `${plural(pending.length, "value")} to review, ${shown.values.length - pending.length} done`
        : `All ${shown.values.length} values reviewed`}
      {document.version > shown.version && ` · v${document.version} is ${STATUS_LABELS[document.status].toLowerCase()}`}
      {document.version > shown.version && (
        <>
          {" "}
          <Link href={versionHref(document.id, document.version)}>View it</Link>
        </>
      )}
    </p>
  );
}

export function DocumentView({ id, selected }: { id: string; selected: number | null }) {
  const router = useRouter();
  const load = useCallback(
    async (signal: AbortSignal): Promise<Data> => {
      const document = await getDocument(id, signal);
      const shown =
        selected === null || selected === document.version
          ? document
          : await getVersion(id, selected, signal);
      return { document, shown };
    },
    [id, selected],
  );
  const { data, error, refresh } = usePolling(load, isActive);

  const back = (
    <p>
      <Link href="/">← All documents</Link>
    </p>
  );
  if (!data) {
    return (
      <>
        {back}
        {error ? (
          <p className="message error" role="alert">
            {error}
          </p>
        ) : (
          <p className="muted">Loading…</p>
        )}
      </>
    );
  }

  const { document, shown } = data;
  const { pending, reviewed } = groupValues(shown.values);
  const list = (title: string, values: typeof shown.values) =>
    values.length > 0 && (
      <section>
        <h2>
          {title} ({values.length})
        </h2>
        {values.map((value) => (
          <ValueCard
            key={value.id}
            value={value}
            reviewable={shown.reviewable}
            onReviewed={refresh}
          />
        ))}
      </section>
    );

  return (
    <>
      {back}
      <h1>{document.title}</h1>
      <p className="muted">
        {TYPE_LABELS[document.type]} · showing version {shown.version} of {document.version}
      </p>
      <Versions {...data} />
      {isInProgress(shown.status) && (
        <section className="card">
          <Stepper status={shown.status} error={shown.error} />
        </section>
      )}
      <Notice key={shown.version} data={data} refresh={refresh} />
      {error && (
        <p className="message error" role="alert">
          {error}. Retrying…
        </p>
      )}
      {list(shown.reviewable ? "Needs your review" : "Never reviewed", pending)}
      {list("Reviewed", reviewed)}
      <NewVersion
        documentId={document.id}
        onUploaded={(version) => {
          router.push(versionHref(document.id, version));
          refresh();
        }}
      />
    </>
  );
}
