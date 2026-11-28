import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import {
  MAX_UPLOAD_BYTES,
  apiErrorSchema,
  documentDetailSchema,
  documentListSchema,
  progressSchema,
  reviewSchema,
  versionAcceptedSchema,
  versionDetailSchema,
  type DocumentType,
} from "@docreview/contracts";
import { createDb } from "@docreview/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { testDatabaseUrl } from "@docreview/db/testing";

/** In-memory mock that handles only the SET NX PX and EVAL used by the lock. */
function createMockRedis(): import("ioredis").Redis {
  const store = new Map<string, { value: string; timer: ReturnType<typeof setTimeout> }>();
  // Only the two methods the lock module calls are implemented.
  return {
    async set(key: string, value: string, px: string, ttl: number, nx: string) {
      if (nx === "NX" && store.has(key)) return null;
      const existing = store.get(key);
      if (existing) clearTimeout(existing.timer);
      const timer = setTimeout(() => store.delete(key), ttl);
      store.set(key, { value, timer });
      return "OK";
    },
    async eval(_script: string, _numKeys: number, key: string, token: string) {
      const entry = store.get(key);
      if (entry?.value === token) { clearTimeout(entry.timer); store.delete(key); return 1; }
      return 0;
    },
  } as unknown as import("ioredis").Redis;
}

const db = createDb(testDatabaseUrl("api"));
const redis = createMockRedis();
let enqueued: string[] = [];
let enqueue = async (versionId: string) => {
  enqueued.push(versionId);
};

let server: Server;
let base: string;

beforeAll(async () => {
  server = createApp({ db, redis, enqueue: (id) => enqueue(id) }).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.close();
  await db.$disconnect();
});

beforeEach(() => {
  enqueued = [];
  enqueue = async (versionId) => {
    enqueued.push(versionId);
  };
});

const pdf = (text = "sample") => Buffer.from(`%PDF-1.4\n${text}`);

function form(fields: Record<string, string>, file: Buffer | null = pdf(), name = "invoice-7.pdf") {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.append(key, value);
  if (file) data.append("file", new Blob([new Uint8Array(file)]), name);
  return data;
}

const post = (path: string, body: FormData) => fetch(base + path, { method: "POST", body });
const get = async (path: string) => {
  const response = await fetch(base + path);
  return { status: response.status, body: await response.json() };
};

async function upload(type: DocumentType = "invoice") {
  const response = await post("/documents", form({ type }));
  expect(response.status).toBe(201);
  return versionAcceptedSchema.parse(await response.json());
}

const versionRow = (documentId: string, versionNo: number) =>
  db.documentVersion.findUniqueOrThrow({
    where: { documentId_versionNo: { documentId, versionNo } },
    omit: { file: true },
  });

/** Stands in for the worker, which arrives in T9. */
async function markExtracted(documentId: string, versionNo: number) {
  const { id } = await versionRow(documentId, versionNo);
  await db.documentVersion.update({ where: { id }, data: { status: "extracted" } });
  return id;
}

describe("GET /health", () => {
  it("is healthy when the database answers", async () => {
    expect(await get("/health")).toEqual({ status: 200, body: { status: "ok" } });
  });

  it("is unhealthy when the database cannot be reached", async () => {
    const unreachable = createDb("postgresql://x:x@127.0.0.1:1/none");
    const other = createApp({ db: unreachable, redis: createMockRedis(), enqueue: async () => {} }).listen(0);
    await new Promise((resolve) => other.once("listening", resolve));
    const { port } = other.address() as AddressInfo;

    expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBe(503);
    other.close();
    await unreachable.$disconnect();
  });
});

describe("POST /documents", () => {
  it("saves a queued version 1, with the file, and asks for extraction", async () => {
    const accepted = await upload();
    const row = await db.documentVersion.findFirstOrThrow({
      where: { documentId: accepted.id },
      include: { document: true },
    });

    expect(accepted).toMatchObject({ version: 1, status: "queued" });
    expect(Buffer.from(row.file).equals(pdf())).toBe(true);
    expect(row.document).toMatchObject({ type: "invoice", title: "invoice-7" });
    expect(enqueued).toEqual([row.id]);
  });

  it("uses the given title", async () => {
    const response = await post("/documents", form({ type: "lease", title: "  Unit 4B  " }));
    const { id } = versionAcceptedSchema.parse(await response.json());
    expect((await db.document.findUniqueOrThrow({ where: { id } })).title).toBe("Unit 4B");
  });

  it("answers without waiting for the queue", async () => {
    enqueue = () => new Promise(() => {});
    expect((await upload()).status).toBe("queued");
  });

  it("still succeeds when the queue is down, leaving the version queued", async () => {
    enqueue = async () => {
      throw new Error("Redis is down");
    };
    const { id } = await upload();
    expect((await versionRow(id, 1)).status).toBe("queued");
  });

  it.each([
    ["no file", () => form({ type: "invoice" }, null)],
    ["a file that is not a PDF", () => form({ type: "invoice" }, Buffer.from("hello"))],
    ["no type", () => form({})],
    ["an unknown type", () => form({ type: "receipt" })],
    ["an unknown field", () => form({ type: "invoice", owner: "me" })],
    [
      "a file over the limit",
      () => form({ type: "invoice" }, Buffer.concat([pdf(), Buffer.alloc(MAX_UPLOAD_BYTES)])),
    ],
  ])("rejects %s and saves nothing", async (_name, body) => {
    const before = await db.documentVersion.count();
    const response = await post("/documents", body());

    expect(response.status).toBe(400);
    expect(apiErrorSchema.parse(await response.json()).error.code).toBe("invalid_request");
    expect(await db.documentVersion.count()).toBe(before);
    expect(enqueued).toEqual([]);
  });

  it("rejects a request that is not multipart", async () => {
    const response = await fetch(`${base}/documents`, { method: "POST", body: "x" });
    expect(response.status).toBe(400);
  });
});

describe("POST /documents/:id/versions", () => {
  it("adds the next version and keeps the earlier one", async () => {
    const { id } = await upload();
    const response = await post(`/documents/${id}/versions`, form({}, pdf("revised")));

    expect(response.status).toBe(201);
    expect(versionAcceptedSchema.parse(await response.json())).toMatchObject({ version: 2 });
    expect(Buffer.from((await db.documentVersion.findFirstOrThrow({ where: { documentId: id, versionNo: 1 } })).file).equals(pdf())).toBe(true);
    expect(enqueued).toHaveLength(2);
  });

  it("gives simultaneous uploads consecutive numbers", async () => {
    const { id } = await upload();
    const responses = await Promise.all(
      Array.from({ length: 8 }, (_, i) => post(`/documents/${id}/versions`, form({}, pdf(`${i}`)))),
    );
    const numbers = await Promise.all(
      responses.map(async (r) => versionAcceptedSchema.parse(await r.json()).version),
    );

    expect(numbers.sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("answers 404 for an unknown document and saves nothing", async () => {
    const before = await db.documentVersion.count();
    const response = await post("/documents/nope/versions", form({}));

    expect(response.status).toBe(404);
    expect(await db.documentVersion.count()).toBe(before);
  });
});

describe("POST /documents/:id/versions/:n/retry", () => {
  const retry = async (id: string, n = 1) => {
    const response = await fetch(`${base}/documents/${id}/versions/${n}/retry`, { method: "POST" });
    return { status: response.status, body: await response.json() };
  };

  const failed = async () => {
    const { id } = await upload();
    await db.documentVersion.updateMany({
      where: { documentId: id },
      data: { status: "failed", attempts: 3, error: "boom" },
    });
    enqueued = [];
    return id;
  };

  it("queues a failed version again with fresh attempts", async () => {
    const id = await failed();
    const { status, body } = await retry(id);
    const row = await versionRow(id, 1);

    expect(status).toBe(200);
    expect(versionAcceptedSchema.parse(body)).toEqual({ id, version: 1, status: "queued" });
    expect(row).toMatchObject({ status: "queued", attempts: 0, error: null });
    expect(enqueued).toEqual([row.id]);
  });

  it("queues once however many times it is clicked", async () => {
    const id = await failed();
    await Promise.all(Array.from({ length: 5 }, () => retry(id)));
    expect(enqueued).toHaveLength(1);
  });

  it.each(["queued", "extracted"] as const)("leaves a %s version unchanged", async (state) => {
    const { id } = await upload();
    if (state === "extracted") await markExtracted(id, 1);
    enqueued = [];

    expect(versionAcceptedSchema.parse((await retry(id)).body).status).toBe(state);
    expect(enqueued).toEqual([]);
  });

  it("answers 404 for an unknown version", async () => {
    const { id } = await upload();
    expect((await retry(id, 7)).status).toBe(404);
    expect((await retry("nope")).status).toBe(404);
  });
});

describe("POST /values/:id/review", () => {
  const review = async (valueId: string, body: unknown, raw?: string) => {
    const response = await fetch(`${base}/values/${valueId}/review`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: raw ?? JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };

  /** An extracted version 1 with an amount and a gap. */
  async function extracted() {
    const { id } = await upload();
    const versionId = await markExtracted(id, 1);
    const total = await db.extractedValue.create({
      data: { versionId, field: "total_amount", fieldType: "money", value: "10.00", evidence: "Total: $10" },
    });
    const gap = await db.extractedValue.create({
      data: { versionId, field: "due_date", fieldType: "date", gapReason: "Not found" },
    });
    return { id, total: total.id, gap: gap.id };
  }

  const shown = async (documentId: string, field: string, versionNo = 1) => {
    const { body } = await get(`/documents/${documentId}/versions/${versionNo}`);
    return versionDetailSchema.parse(body).values.find((v) => v.field === field)!;
  };

  const reviewCount = (valueId: string) => db.review.count({ where: { valueId } });

  it("approves a value as it is", async () => {
    const { id, total } = await extracted();
    const response = await review(total, { action: "approve" });

    expect(response.status).toBe(201);
    expect(reviewSchema.parse(response.body)).toMatchObject({ action: "approved", correctedValue: null });
    expect(await shown(id, "total_amount")).toMatchObject({ reviewState: "approved", effectiveValue: "10.00" });
  });

  it("stores a correction beside the value, leaving the extraction as it was", async () => {
    const { id, total } = await extracted();
    await review(total, { action: "correct", value: " 12.50 ", note: "misread" });

    expect(await shown(id, "total_amount")).toMatchObject({
      value: "10.00",
      evidence: "Total: $10",
      effectiveValue: "12.50",
      reviewState: "corrected",
      reviews: [{ correctedValue: "12.50", note: "misread" }],
    });
  });

  it("keeps every review, and the latest wins", async () => {
    const { id, total } = await extracted();
    await review(total, { action: "correct", value: "12.50" });
    await review(total, { action: "approve" });
    const value = await shown(id, "total_amount");

    expect(value).toMatchObject({ reviewState: "approved", effectiveValue: "10.00" });
    expect(value.reviews.map((r) => r.action)).toEqual(["corrected", "approved"]);
  });

  it("lets a gap be confirmed or filled in", async () => {
    const { id, gap } = await extracted();
    await review(gap, { action: "approve" });
    expect(await shown(id, "due_date")).toMatchObject({ reviewState: "approved", effectiveValue: null });

    await review(gap, { action: "correct", value: "2025-10-14" });
    expect(await shown(id, "due_date")).toMatchObject({ value: null, effectiveValue: "2025-10-14" });
  });

  it.each([
    ["a value in the wrong format", { action: "correct", value: "$12.50" }],
    ["a correction without a value", { action: "correct" }],
    ["an approval with a value", { action: "approve", value: "1" }],
    ["an unknown action", { action: "reject" }],
    ["an empty body", {}],
  ])("rejects %s and saves nothing", async (_name, body) => {
    const { total } = await extracted();
    const response = await review(total, body);

    expect(response.status).toBe(400);
    expect(apiErrorSchema.parse(response.body).error.code).toBe("invalid_request");
    expect(await reviewCount(total)).toBe(0);
  });

  it("rejects broken JSON", async () => {
    const { total } = await extracted();
    expect((await review(total, null, "{nope")).status).toBe(400);
  });

  it("answers 404 for an unknown value", async () => {
    expect((await review("nope", { action: "approve" })).status).toBe(404);
  });

  it("answers 409 once a newer version is extracted, and keeps the old reviews", async () => {
    const { id, total } = await extracted();
    await review(total, { action: "approve" });
    await post(`/documents/${id}/versions`, form({}));
    await markExtracted(id, 2);
    const response = await review(total, { action: "correct", value: "1.00" });

    expect(response.status).toBe(409);
    expect(apiErrorSchema.parse(response.body).error.code).toBe("version_superseded");
    expect(await reviewCount(total)).toBe(1);
    expect((await shown(id, "total_amount")).reviewState).toBe("approved");
  });

  it.each(["queued", "failed"] as const)(
    "still accepts reviews while the newer version is %s",
    async (status) => {
      const { id, total } = await extracted();
      await post(`/documents/${id}/versions`, form({}));
      await db.documentVersion.updateMany({ where: { documentId: id, versionNo: 2 }, data: { status } });

      expect((await review(total, { action: "approve" })).status).toBe(201);
    },
  );
});

describe("reading documents", () => {
  /** v1 extracted with a value and a gap, both reviewed; v2 extracted with the value carried. */
  async function twoVersions() {
    const { id } = await upload();
    const v1 = await markExtracted(id, 1);
    // Created out of order on purpose: the view follows the field definitions.
    const total = await db.extractedValue.create({
      data: { versionId: v1, field: "total_amount", fieldType: "money", value: "10.00", evidence: "Total: $10" },
    });
    const number = await db.extractedValue.create({
      data: { versionId: v1, field: "invoice_number", fieldType: "string", gapReason: "Not found" },
    });
    const original = await db.review.create({
      data: { valueId: total.id, action: "corrected", correctedValue: "11.00", note: "typo" },
    });
    await db.review.create({ data: { valueId: number.id, action: "approved" } });

    await post(`/documents/${id}/versions`, form({}, pdf("revised")));
    const v2 = await markExtracted(id, 2);
    const carried = await db.extractedValue.create({
      data: { versionId: v2, field: "total_amount", fieldType: "money", value: "10.00", evidence: "Total: $10", previousValueId: total.id },
    });
    await db.review.create({
      data: { valueId: carried.id, action: "corrected", correctedValue: "11.00", note: "typo", carriedFromReviewId: original.id },
    });
    await db.extractedValue.create({
      data: { versionId: v2, field: "invoice_number", fieldType: "string", value: "A-1", evidence: "No. A-1", previousValueId: number.id },
    });
    return { id, original };
  }

  it("returns the current version with its values, in field order", async () => {
    const { id, original } = await twoVersions();
    const { status, body } = await get(`/documents/${id}`);
    const document = documentDetailSchema.parse(body);
    const [number, total] = document.values;

    expect(status).toBe(200);
    expect(document).toMatchObject({ version: 2, status: "extracted", latestExtractedVersion: 2, reviewable: true });
    expect(document.values.map((v) => v.field)).toEqual(["invoice_number", "total_amount"]);
    expect(total).toMatchObject({
      reviewState: "carried_over",
      value: "10.00",
      effectiveValue: "11.00",
      reviews: [{ carriedFromReviewId: original.id }],
      previous: { versionNo: 1, value: "10.00", review: { id: original.id, note: "typo" } },
    });
    expect(number).toMatchObject({
      reviewState: "pending",
      effectiveValue: "A-1",
      previous: { versionNo: 1, value: null, gapReason: "Not found", review: { action: "approved" } },
    });
  });

  it("keeps earlier versions and their reviews readable, but not reviewable", async () => {
    const { id } = await twoVersions();
    const version = versionDetailSchema.parse((await get(`/documents/${id}/versions/1`)).body);

    expect(version).toMatchObject({ version: 1, reviewable: false });
    expect(version.values.map((v) => v.reviewState)).toEqual(["approved", "corrected"]);
  });

  it("shows no values while the newest version waits, and keeps the older one reviewable", async () => {
    const { id } = await twoVersions();
    await post(`/documents/${id}/versions`, form({}));

    const document = documentDetailSchema.parse((await get(`/documents/${id}`)).body);
    const previous = versionDetailSchema.parse((await get(`/documents/${id}/versions/2`)).body);

    expect(document).toMatchObject({ version: 3, status: "queued", values: [], reviewable: false, latestExtractedVersion: 2 });
    expect(previous.reviewable).toBe(true);
  });

  it("reports a failed version with its reason", async () => {
    const { id } = await upload();
    await db.documentVersion.updateMany({ where: { documentId: id }, data: { status: "failed", error: "No text in PDF" } });
    const document = documentDetailSchema.parse((await get(`/documents/${id}`)).body);

    expect(document).toMatchObject({ status: "failed", error: "No text in PDF", values: [] });
  });

  it("counts progress for the current version", async () => {
    const { id } = await twoVersions();
    const progress = progressSchema.parse((await get(`/documents/${id}/progress`)).body);

    expect(progress).toEqual({ version: 2, pending: 1, approved: 0, corrected: 0, carriedOver: 1, total: 2 });
  });

  it("lists documents with status and progress, without file contents", async () => {
    const { id } = await twoVersions();
    const { body } = await get("/documents");
    const listed = documentListSchema.parse(body).documents.find((d) => d.id === id);

    expect(listed).toMatchObject({ version: 2, status: "extracted", progress: { carriedOver: 1, pending: 1 } });
    expect(JSON.stringify(body)).not.toContain('"file"');
  });

  it.each([
    "/documents/nope",
    "/documents/nope/progress",
    "/documents/nope/versions/1",
    "/nowhere",
  ])("answers 404 for %s", async (path) => {
    const { status, body } = await get(path);
    expect(status).toBe(404);
    expect(apiErrorSchema.parse(body).error.code).toBe("not_found");
  });

  it.each(["0", "99", "1.5", "abc", "99999999999999999999"])(
    "answers 404 for version %s",
    async (n) => {
      const { id } = await upload();
      expect((await get(`/documents/${id}/versions/${n}`)).status).toBe(404);
    },
  );
});
