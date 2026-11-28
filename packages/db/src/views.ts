import {
  FIELD_DEFINITIONS,
  type DocumentDetail,
  type DocumentList,
  type DocumentType,
  type ExtractedValue,
  type Progress,
  type Review,
  type VersionDetail,
} from "@docreview/contracts";
import { countProgress, effectiveValue, reviewStateOf } from "@docreview/core";
import type { Db } from "./client.js";
import { Prisma } from "./generated/prisma/client.js";

// Everything about a version except the PDF itself, which no view needs.
const versionColumns = {
  id: true,
  documentId: true,
  versionNo: true,
  status: true,
  error: true,
  createdAt: true,
} as const;

const reviewsOldestFirst = { orderBy: { id: "asc" } } as const;

const valueInclude = {
  reviews: reviewsOldestFirst,
  previousValue: {
    include: { reviews: reviewsOldestFirst, version: { select: { versionNo: true } } },
  },
} satisfies Prisma.ExtractedValueInclude;

type ValueRow = Prisma.ExtractedValueGetPayload<{ include: typeof valueInclude }>;
type ReviewRow = ValueRow["reviews"][number];
type Tx = Prisma.TransactionClient;

const snapshot = <T>(db: Db, read: (tx: Tx) => Promise<T>) =>
  db.$transaction(read);

export const toReview = (row: ReviewRow): Review => ({
  id: row.id,
  action: row.action,
  correctedValue: row.correctedValue,
  note: row.note,
  carriedFromReviewId: row.carriedFromReviewId,
  createdAt: row.createdAt.toISOString(),
});

function toValue(row: ValueRow): ExtractedValue {
  const before = row.previousValue;
  const lastBefore = before?.reviews.at(-1);
  return {
    id: row.id,
    field: row.field,
    fieldType: row.fieldType,
    value: row.value,
    evidence: row.evidence,
    gapReason: row.gapReason,
    effectiveValue: effectiveValue(row.value, row.reviews),
    reviewState: reviewStateOf(row.reviews),
    reviews: row.reviews.map(toReview),
    previous: before
      ? {
          versionNo: before.version.versionNo,
          value: before.value,
          evidence: before.evidence,
          gapReason: before.gapReason,
          review: lastBefore ? toReview(lastBefore) : null,
        }
      : null,
  };
}

/** A version's values in the order the document type lists its fields. */
async function valuesOf(tx: Tx, versionId: string, type: DocumentType) {
  const rows = await tx.extractedValue.findMany({ where: { versionId }, include: valueInclude });
  const order = FIELD_DEFINITIONS[type].map((definition) => definition.field);
  return rows.sort((a, b) => order.indexOf(a.field) - order.indexOf(b.field)).map(toValue);
}

const newestExtracted = async (tx: Tx, documentId: string) => {
  const row = await tx.documentVersion.findFirst({
    where: { documentId, status: "extracted" },
    orderBy: { versionNo: "desc" },
    select: { versionNo: true },
  });
  return row?.versionNo ?? null;
};

async function progressOf(
  tx: Tx,
  version: { id: string; versionNo: number },
): Promise<Progress> {
  const rows = await tx.extractedValue.findMany({
    where: { versionId: version.id },
    select: { reviews: reviewsOldestFirst },
  });
  return {
    version: version.versionNo,
    ...countProgress(rows.map((row) => reviewStateOf(row.reviews))),
  };
}

const currentVersion = (tx: Tx, documentId: string) =>
  tx.documentVersion.findFirst({
    where: { documentId },
    orderBy: { versionNo: "desc" },
    select: versionColumns,
  });

export function listDocuments(db: Db): Promise<DocumentList> {
  return snapshot(db, async (tx) => {
    const rows = await tx.document.findMany({
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      include: {
        versions: { orderBy: { versionNo: "desc" }, take: 1, select: versionColumns },
      },
    });
    const versionIds = rows.map((r) => r.versions[0]?.id).filter(Boolean) as string[];
    const allValues = await tx.extractedValue.findMany({
      where: { versionId: { in: versionIds } },
      select: { versionId: true, reviews: reviewsOldestFirst },
    });
    const valuesByVersion = new Map<string, typeof allValues>();
    for (const v of allValues) {
      let arr = valuesByVersion.get(v.versionId);
      if (!arr) { arr = []; valuesByVersion.set(v.versionId, arr); }
      arr.push(v);
    }
    const documents: DocumentList["documents"] = [];
    for (const { id, type, title, versions } of rows) {
      const [current] = versions;
      if (!current) continue;
      const vals = valuesByVersion.get(current.id) ?? [];
      documents.push({
        id,
        type,
        title,
        version: current.versionNo,
        status: current.status,
        error: current.error,
        progress: {
          version: current.versionNo,
          ...countProgress(vals.map((row) => reviewStateOf(row.reviews))),
        },
      });
    }
    return { documents };
  });
}

export function getDocument(db: Db, documentId: string): Promise<DocumentDetail | null> {
  return snapshot(db, async (tx) => {
    const document = await tx.document.findUnique({ where: { id: documentId } });
    const current = document && (await currentVersion(tx, documentId));
    if (!document || !current) return null;

    const latestExtractedVersion = await newestExtracted(tx, documentId);
    return {
      id: document.id,
      type: document.type,
      title: document.title,
      version: current.versionNo,
      status: current.status,
      error: current.error,
      createdAt: current.createdAt.toISOString(),
      reviewable: current.versionNo === latestExtractedVersion,
      latestExtractedVersion,
      values:
        current.status === "extracted" ? await valuesOf(tx, current.id, document.type) : [],
    };
  });
}

export function getVersion(
  db: Db,
  documentId: string,
  versionNo: number,
): Promise<VersionDetail | null> {
  return snapshot(db, async (tx) => {
    const version = await tx.documentVersion.findUnique({
      where: { documentId_versionNo: { documentId, versionNo } },
      select: { ...versionColumns, document: { select: { type: true } } },
    });
    if (!version) return null;

    return {
      documentId,
      version: version.versionNo,
      status: version.status,
      error: version.error,
      createdAt: version.createdAt.toISOString(),
      reviewable: version.versionNo === (await newestExtracted(tx, documentId)),
      values:
        version.status === "extracted"
          ? await valuesOf(tx, version.id, version.document.type)
          : [],
    };
  });
}

/** Counts for the current version. */
export function getProgress(db: Db, documentId: string): Promise<Progress | null> {
  return snapshot(db, async (tx) => {
    const current = await currentVersion(tx, documentId);
    return current ? progressOf(tx, current) : null;
  });
}
