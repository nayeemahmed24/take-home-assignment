/** End to end against the real model: real PDFs, real database, real Gemini. */
import { readFileSync } from "node:fs";
import type { DocumentType } from "@docreview/contracts";
import { findEvidence } from "@docreview/core";
import { addVersion, createDb, createDocument } from "@docreview/db";
import { testDatabaseUrl } from "@docreview/db/testing";
import type { Redis } from "ioredis";
import { afterAll, describe, expect, it } from "vitest";
import { createGemini } from "../src/gemini.js";
import { processVersion } from "../src/process.js";

function createMockRedis(): Redis {
  const store = new Map<string, { value: string; timer: ReturnType<typeof setTimeout> }>();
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
  } as unknown as Redis;
}

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) throw new Error("GEMINI_API_KEY is not set (put it in .env)");

const db = createDb(testDatabaseUrl("worker"));
const redis = createMockRedis();
const llm = createGemini({ apiKey, model: process.env.LLM_MODEL || "gemini-3.8-flash" });
afterAll(() => db.$disconnect());

const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../../../fixtures/documents/${name}.pdf`, import.meta.url)));

/** Runs one version to the end, waiting out retries such as rate limits. */
async function extract(versionId: string) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const outcome = await processVersion({ db, redis, llm }, versionId);
    if (outcome !== "queued") break;
    await new Promise((resolve) => setTimeout(resolve, 20_000));
    await db.documentVersion.update({ where: { id: versionId }, data: { nextRunAt: new Date(0) } });
  }
  const version = await db.documentVersion.findUniqueOrThrow({
    where: { id: versionId },
    omit: { file: true },
    include: { extractedValues: { include: { reviews: true } }, attemptLog: true },
  });
  expect(version.status, version.error ?? "").toBe("extracted");
  return version;
}

type Expected = Record<string, string | null>;

const samples: [file: string, type: DocumentType, expected: Expected][] = [
  [
    "invoice-001",
    "invoice",
    {
      invoice_number: "INV-2025-0847",
      issue_date: "2025-09-14",
      due_date: "2025-10-14",
      vendor_name: "MERIDIAN OFFICE SUPPLIES LLC",
      total_amount: "5230.29",
    },
  ],
  [
    "invoice-001.v2",
    "invoice",
    {
      invoice_number: "INV-2025-0847",
      issue_date: "2025-09-14",
      due_date: "2025-11-13",
      vendor_name: "MERIDIAN OFFICE SUPPLIES LLC",
      total_amount: "6126.45",
    },
  ],
  [
    "lease-excerpt-001",
    "lease",
    {
      tenant_name: "Dana Okafor",
      monthly_rent: "2350.00",
      security_deposit: "3525.00",
      lease_start: "2025-03-01",
      term_months: "24",
    },
  ],
  [
    "market-report-excerpt-001",
    "market_report",
    {
      report_quarter: "Q3 2025",
      market_area: "Eastport-Harborview Submarket",
      vacancy_rate: "4.2",
      average_rent_1br: "1985.00",
      year_over_year_rent_growth: "3.8",
      median_household_income: null,
    },
  ],
];

describe("Gemini extracts the sample documents", () => {
  it.each(samples)("%s", async (file, type, expected) => {
    const { versionId } = await createDocument(db, { type, title: file, file: fixture(file) });
    const version = await extract(versionId);

    const actual = Object.fromEntries(version.extractedValues.map((v) => [v.field, v.value]));
    const gaps = version.extractedValues.filter((v) => v.value === null);
    console.log(file, actual, gaps.map((g) => `${g.field}: ${g.gapReason}`));

    expect(actual).toEqual(expected);
    for (const value of version.extractedValues.filter((v) => v.value !== null)) {
      expect(findEvidence(version.parsedText!, value.evidence!), value.field).not.toEqual([]);
    }
    for (const gap of gaps) expect(gap.gapReason).toBeTruthy();
    expect(version.attemptLog.at(-1)?.prompt).toContain("<document>");
    expect(version.attemptLog.at(-1)?.rawResponse).toContain('"fields"');
  });
});

describe("Gemini and the revised invoice", () => {
  // The model may quote differently from run to run, so try more than once.
  it.each([1, 2, 3])("leaves exactly the changed fields to review (run %i)", async () => {
    const first = await createDocument(db, { type: "invoice", title: "rev", file: fixture("invoice-001") });
    for (const value of (await extract(first.versionId)).extractedValues) {
      await db.review.create({ data: { valueId: value.id, action: "approved" } });
    }

    const second = (await addVersion(db, redis, first.documentId, fixture("invoice-001.v2")))!;
    const version = await extract(second.versionId);
    const pending = version.extractedValues.filter((v) => v.reviews.length === 0);
    console.log("pending after revision:", pending.map((v) => v.field).sort());

    expect(pending.map((v) => v.field).sort()).toEqual(["due_date", "total_amount"]);
  });
});
