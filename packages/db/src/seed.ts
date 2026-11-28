import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DOCUMENT_TYPES, type DocumentType } from "@docreview/contracts";
import type { Db } from "./client.js";

interface ManifestEntry {
  id: string;
  type: string;
  title: string;
  versions: { version: number; file: string }[];
}

function toDocumentType(type: string): DocumentType {
  const known = DOCUMENT_TYPES.find((candidate) => candidate === type);
  if (!known) throw new Error(`Unknown document type in manifest: ${type}`);
  return known;
}

/**
 * Seeds version 1 of each fixture document. Safe to run on every start:
 * existing rows are left exactly as they are.
 */
export async function seed(db: Db, fixturesDir: string): Promise<{ created: number }> {
  const manifest: ManifestEntry[] = JSON.parse(
    await readFile(join(fixturesDir, "documents.json"), "utf8"),
  );
  let created = 0;

  for (const entry of manifest) {
    const first = entry.versions.find((v) => v.version === 1);
    if (!first) throw new Error(`No version 1 for ${entry.id}`);
    const file = new Uint8Array(await readFile(join(fixturesDir, first.file)));

    created += await db.$transaction(async (tx) => {
      await tx.document.createMany({
        data: [{ id: entry.id, type: toDocumentType(entry.type), title: entry.title }],
        skipDuplicates: true,
      });
      const { count } = await tx.documentVersion.createMany({
        data: [
          {
            documentId: entry.id,
            versionNo: 1,
            file,
            fileSha256: createHash("sha256").update(file).digest("hex"),
            // Due long ago, so the scheduler queues it on its first pass.
            nextRunAt: new Date(0),
          },
        ],
        skipDuplicates: true,
      });
      return count;
    });
  }

  return { created };
}
