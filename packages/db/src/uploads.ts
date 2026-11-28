import { createHash } from "node:crypto";
import type { DocumentType, VersionStatus } from "@docreview/contracts";
import type { Redis } from "ioredis";
import type { Db } from "./client.js";
import { withDocumentLock } from "./lock.js";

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

/**
 * Saves a new queued version. The Redis lock makes simultaneous uploads wait
 * for each other, so they get consecutive numbers. Returns null for an unknown document.
 */
export async function addVersion(
  db: Db,
  redis: Redis,
  documentId: string,
  file: Uint8Array,
): Promise<NewVersion | null> {
  const doc = await db.document.findUnique({ where: { id: documentId }, select: { id: true } });
  if (!doc) return null;

  return withDocumentLock(redis, documentId, async () => {
    const newest = await db.documentVersion.aggregate({
      where: { documentId },
      _max: { versionNo: true },
    });
    const version = await db.documentVersion.create({
      data: { documentId, versionNo: (newest._max.versionNo ?? 0) + 1, ...fileColumns(file) },
      select: created,
    });
    return toNewVersion(version);
  });
}
