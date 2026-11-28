import { createHash } from "node:crypto";
import type { DocumentType, VersionStatus } from "@docreview/contracts";
import type { Db } from "./client.js";

export interface NewVersion {
  documentId: string;
  versionId: string;
  versionNo: number;
  status: VersionStatus;
}

const fileColumns = (file: Uint8Array) => ({
  file: new Uint8Array(file),
  fileSha256: createHash("sha256").update(file).digest("hex"),
});

const created = { id: true, documentId: true, versionNo: true, status: true } as const;

const toNewVersion = (row: {
  id: string;
  documentId: string;
  versionNo: number;
  status: VersionStatus;
}): NewVersion => ({
  documentId: row.documentId,
  versionId: row.id,
  versionNo: row.versionNo,
  status: row.status,
});

/** Saves a document and its queued version 1 in one transaction. */
export async function createDocument(
  db: Db,
  input: { type: DocumentType; title: string; file: Uint8Array },
): Promise<NewVersion> {
  return db.$transaction(async (tx) => {
    const document = await tx.document.create({
      data: { type: input.type, title: input.title },
      select: { id: true },
    });
    const version = await tx.documentVersion.create({
      data: { documentId: document.id, versionNo: 1, ...fileColumns(input.file) },
      select: created,
    });
    return toNewVersion(version);
  });
}

/** Locks the document row until the transaction ends. False if there is no such document. */
export async function lockDocument(
  tx: Pick<Db, "$queryRaw">,
  documentId: string,
): Promise<boolean> {
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT id FROM documents WHERE id = ${documentId} FOR UPDATE`;
  return rows.length > 0;
}

/**
 * Saves a new queued version. The row lock makes simultaneous uploads wait for
 * each other, so they get consecutive numbers. Returns null for an unknown document.
 */
export async function addVersion(
  db: Db,
  documentId: string,
  file: Uint8Array,
): Promise<NewVersion | null> {
  return db.$transaction(
    async (tx) => {
      if (!(await lockDocument(tx, documentId))) return null;
      const newest = await tx.documentVersion.aggregate({
        where: { documentId },
        _max: { versionNo: true },
      });
      const version = await tx.documentVersion.create({
        data: { documentId, versionNo: (newest._max.versionNo ?? 0) + 1, ...fileColumns(file) },
        select: created,
      });
      return toNewVersion(version);
    },
    // Waiting for the lock counts against these limits.
    { maxWait: 10_000, timeout: 20_000 },
  );
}
