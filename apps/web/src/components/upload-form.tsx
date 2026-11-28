"use client";

import { DOCUMENT_TYPES, MAX_UPLOAD_BYTES } from "@docreview/contracts";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { uploadDocument } from "../lib/api";
import { isInProgress } from "../lib/steps";
import { TYPE_LABELS, type DocumentRow } from "../lib/summary";
import { Stepper } from "./stepper";

/** The upload being followed: still being sent, or saved and known by id. */
type Tracked = { name: string; id: string | null } | null;

interface Props {
  documents: readonly DocumentRow[];
  onUploaded: () => void;
}

function UploadProgress({ tracked, document }: { tracked: NonNullable<Tracked>; document?: DocumentRow }) {
  // Saved but not yet in the refreshed list means it has just been queued.
  const status = tracked.id === null ? "uploading" : (document?.status ?? "queued");

  const title = document?.title ?? tracked.name;

  return (
    <div className="upload-progress" role="status">
      {isInProgress(status) ? (
        <>
          <div className="title">{title}</div>
          <Stepper status={status} error={document?.error} />
        </>
      ) : (
        <div className="title">
          {title}: {status === "extracted" ? "extraction complete" : "extraction failed"}
        </div>
      )}
      {document?.error && <div className="error-text">{document.error}</div>}
      {tracked.id && !isInProgress(status) && (
        <Link href={`/documents/${encodeURIComponent(tracked.id)}`}>
          {status === "extracted" ? "Review its values" : "Open the document to retry"}
        </Link>
      )}
    </div>
  );
}

export function UploadForm({ documents, onUploaded }: Props) {
  const [tracked, setTracked] = useState<Tracked>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = tracked !== null && tracked.id === null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    const file = form.get("file");
    const fail = (message: string) => {
      setTracked(null);
      setProblem(message);
    };
    if (!(file instanceof File) || file.size === 0) return fail("Choose a PDF file");
    if (file.size > MAX_UPLOAD_BYTES) return fail("The file is larger than 10 MB");
    // An empty title means "use the file name".
    const title = String(form.get("title")).trim();
    if (!title) form.delete("title");

    const name = title || file.name;
    setTracked({ name, id: null });
    setProblem(null);
    try {
      const accepted = await uploadDocument(form);
      element.reset();
      setTracked({ name, id: accepted.id });
      onUploaded();
    } catch (error) {
      fail(error instanceof Error ? error.message : "Upload failed");
    }
  }

  return (
    <section className="card">
      <h2>Upload a document</h2>
      <form className="upload" onSubmit={submit}>
        <label>
          Type
          <select name="type">
            {DOCUMENT_TYPES.map((type) => (
              <option key={type} value={type}>
                {TYPE_LABELS[type]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Title (optional)
          <input name="title" type="text" maxLength={200} placeholder="Uses the file name" />
        </label>
        <label>
          PDF file
          <input name="file" type="file" accept="application/pdf,.pdf" />
        </label>
        <button type="submit" disabled={busy}>
          {busy ? "Uploading…" : "Upload"}
        </button>
      </form>
      {tracked && (
        <UploadProgress tracked={tracked} document={documents.find((d) => d.id === tracked.id)} />
      )}
      {problem && (
        <p className="message error" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}
