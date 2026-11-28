"use client";

import { DOCUMENT_TYPES, MAX_UPLOAD_BYTES } from "@docreview/contracts";
import { useState, type FormEvent } from "react";
import { uploadDocument } from "../lib/api";
import { TYPE_LABELS } from "../lib/summary";

type Message = { kind: "ok" | "error"; text: string } | null;

export function UploadForm({ onUploaded }: { onUploaded: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return setMessage({ kind: "error", text: "Choose a PDF file" });
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return setMessage({ kind: "error", text: "The file is larger than 10 MB" });
    }
    // An empty title means "use the file name".
    if (!String(form.get("title")).trim()) form.delete("title");

    setBusy(true);
    setMessage(null);
    try {
      await uploadDocument(form);
      element.reset();
      setMessage({ kind: "ok", text: "Uploaded. Extraction has been queued." });
      onUploaded();
    } catch (error) {
      setMessage({ kind: "error", text: error instanceof Error ? error.message : "Upload failed" });
    } finally {
      setBusy(false);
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
      {message && (
        <p className={`message ${message.kind}`} role={message.kind === "error" ? "alert" : "status"}>
          {message.text}
        </p>
      )}
    </section>
  );
}
