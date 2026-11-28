import { readFileSync } from "node:fs";
import {
  addVersion,
  claimVersion,
  completeExtraction,
  createDb,
  createDocument,
  recoverStuck,
  renewLease,
  reviewValue,
  startAttempt,
} from "@docreview/db";
import { testDatabaseUrl } from "@docreview/db/testing";
import { afterAll, describe, expect, it } from "vitest";
import { ExtractionError } from "../src/errors.js";
import type { Llm } from "../src/llm.js";
import { processVersion } from "../src/process.js";

const db = createDb(testDatabaseUrl("worker"));
afterAll(() => db.$disconnect());

const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../../../fixtures/documents/${name}.pdf`, import.meta.url)));

type Answer = [field: string, value: string, quote: string];

const invoiceAnswers = (due: string, total: string, shown: string): Answer[] => [
  ["invoice_number", "INV-2025-0847", "Invoice Number: INV-2025-0847"],
  ["issue_date", "2025-09-14", "Issue Date: 2025-09-14"],
  ["due_date", due, `Due Date: ${due}`],
  ["vendor_name", "MERIDIAN OFFICE SUPPLIES LLC", "MERIDIAN OFFICE SUPPLIES LLC"],
  ["total_amount", total, `Total Due: $${shown}`],
];
const v1 = invoiceAnswers("2025-10-14", "5230.29", "5,230.29");
const v2 = invoiceAnswers("2025-11-13", "6126.45", "6,126.45");

const json = (answers: Answer[]) =>
  JSON.stringify({
    fields: answers.map(([field, value, quote]) => ({ field, value, quote, reason: null })),
  });

/** A stand-in model. It counts its calls and answers however a test needs. */
function fakeLlm(answer: (text: string, signal: AbortSignal) => Promise<string> | string) {
  const llm: Llm & { calls: number } = {
    model: "fake-model",
    calls: 0,
    async extract(_prompt, { text }, signal) {
      llm.calls++;
      return answer(text, signal);
    },
  };
  return llm;
}

const invoiceLlm = () =>
  fakeLlm((text) => json(text.includes("(REVISED)") ? v2 : v1));

const newInvoice = (file = fixture("invoice-001")) =>
  createDocument(db, { type: "invoice", title: "test", file });

const state = (versionId: string) =>
  db.documentVersion.findUniqueOrThrow({
    where: { id: versionId },
    omit: { file: true },
    include: {
      extractedValues: { include: { reviews: true }, orderBy: { field: "asc" } },
      attemptLog: { orderBy: { startedAt: "asc" } },
    },
  });

/** Makes a waiting retry due immediately. */
const skipDelay = (id: string) =>
  db.documentVersion.update({ where: { id }, data: { nextRunAt: new Date(0) } });

describe("processVersion", () => {
  it("extracts a real PDF, storing text, values, prompt and raw response", async () => {
    const { versionId } = await newInvoice();
    expect(await processVersion({ db, llm: invoiceLlm() }, versionId)).toBe("extracted");

    const version = await state(versionId);
    expect(version).toMatchObject({ status: "extracted", error: null, leaseToken: null });
    expect(version.parsedText).toContain("Total Due: $5,230.29");
    expect(version.extractedValues).toHaveLength(5);
    expect(version.extractedValues.every((v) => v.value && v.evidence)).toBe(true);
    expect(version.attemptLog).toMatchObject([
      { outcome: "succeeded", model: "fake-model", rawResponse: json(v1) },
    ]);
    expect(version.attemptLog[0]?.prompt).toContain("INV-2025-0847");
  });

  it("does nothing the second time", async () => {
    const { versionId } = await newInvoice();
    const llm = invoiceLlm();
    await processVersion({ db, llm }, versionId);

    expect(await processVersion({ db, llm }, versionId)).toBe("skipped");
    expect(llm.calls).toBe(1);
    expect((await state(versionId)).extractedValues).toHaveLength(5);
  });

  it("calls the model once when many workers get the same job", async () => {
    const { versionId } = await newInvoice();
    const llm = invoiceLlm();
    const outcomes = await Promise.all(
      Array.from({ length: 6 }, () => processVersion({ db, llm }, versionId)),
    );

    expect(outcomes.filter((o) => o === "extracted")).toHaveLength(1);
    expect(llm.calls).toBe(1);
    expect((await state(versionId)).extractedValues).toHaveLength(5);
  });

  it("stores an invented quote as a gap", async () => {
    const { versionId } = await newInvoice();
    const invented = fakeLlm(() => json([["total_amount", "9.00", "Total Due: $9.00"]]));
    await processVersion({ db, llm: invented }, versionId);

    const total = (await state(versionId)).extractedValues.find((v) => v.field === "total_amount");
    expect(total).toMatchObject({ value: null, evidence: null });
    expect(total?.gapReason).toMatch(/not in the document/);
  });

  it("carries reviews to the revised invoice, leaving the two changed values", async () => {
    const first = await newInvoice();
    await processVersion({ db, llm: invoiceLlm() }, first.versionId);
    for (const value of (await state(first.versionId)).extractedValues) {
      await db.review.create({ data: { valueId: value.id, action: "approved" } });
    }
    const second = (await addVersion(db, first.documentId, fixture("invoice-001.v2")))!;
    await processVersion({ db, llm: invoiceLlm() }, second.versionId);

    const values = (await state(second.versionId)).extractedValues;
    expect(values.filter((v) => v.reviews.length === 0).map((v) => v.field)).toEqual([
      "due_date",
      "total_amount",
    ]);
    expect(values.every((v) => v.previousValueId !== null)).toBe(true);
    for (const value of values.filter((v) => v.reviews.length > 0)) {
      expect(value.reviews[0]?.carriedFromReviewId).not.toBeNull();
    }
    // Nothing of version 1 was touched.
    expect((await state(first.versionId)).extractedValues.every((v) => v.reviews.length === 1)).toBe(true);
  });
});

describe("a failure while the values are being saved", () => {
  it("saves nothing, so a retry can complete", async () => {
    const { versionId } = await newInvoice();
    // Makes the database refuse one value partway through the commit.
    await db.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION test_refuse() RETURNS trigger AS
      $$ BEGIN RAISE EXCEPTION 'simulated crash'; END $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe(`CREATE TRIGGER test_refuse BEFORE INSERT ON extracted_values
      FOR EACH ROW WHEN (NEW.field = 'total_amount' AND NEW.version_id = '${versionId}')
      EXECUTE FUNCTION test_refuse()`);

    try {
      expect(await processVersion({ db, llm: invoiceLlm() }, versionId)).toBe("queued");
      expect((await state(versionId)).extractedValues).toEqual([]);
    } finally {
      await db.$executeRawUnsafe("DROP TRIGGER test_refuse ON extracted_values");
    }

    await skipDelay(versionId);
    expect(await processVersion({ db, llm: invoiceLlm() }, versionId)).toBe("extracted");
    expect((await state(versionId)).extractedValues).toHaveLength(5);
  });
});

describe("processVersion: failures", () => {
  const temporary = () =>
    fakeLlm(() => {
      throw new ExtractionError("The model is busy", { retryable: true });
    });

  it("requeues a temporary error and fails after three attempts", async () => {
    const { versionId } = await newInvoice();
    const llm = temporary();

    expect(await processVersion({ db, llm }, versionId)).toBe("queued");
    // The retry is not due yet.
    expect(await processVersion({ db, llm }, versionId)).toBe("skipped");
    await skipDelay(versionId);
    expect(await processVersion({ db, llm }, versionId)).toBe("queued");
    await skipDelay(versionId);
    expect(await processVersion({ db, llm }, versionId)).toBe("failed");

    const version = await state(versionId);
    expect(version).toMatchObject({ status: "failed", error: "The model is busy", attempts: 3 });
    expect(version.attemptLog.map((a) => a.outcome)).toEqual(["failed", "failed", "failed"]);
    expect(version.extractedValues).toEqual([]);
  });

  it("fails an unreadable PDF at once, without calling the model", async () => {
    const { versionId } = await newInvoice(new TextEncoder().encode("%PDF-1.4 broken"));
    const llm = invoiceLlm();

    expect(await processVersion({ db, llm }, versionId)).toBe("failed");
    expect(llm.calls).toBe(0);
    expect((await state(versionId)).error).toMatch(/could not be read/);
  });

  it.each([
    ["text that is not JSON", "Sure! Here are the values."],
    ["JSON of the wrong shape", '{"values": []}'],
  ])("keeps the raw response when the model returns %s", async (_name, raw) => {
    const { versionId } = await newInvoice();
    expect(await processVersion({ db, llm: fakeLlm(() => raw) }, versionId)).toBe("queued");
    expect((await state(versionId)).attemptLog[0]).toMatchObject({ outcome: "failed", rawResponse: raw });
  });

  it("gives up on a model that never answers", async () => {
    const { versionId } = await newInvoice();
    const silent = fakeLlm(
      (_text, signal) =>
        new Promise<string>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
    );

    expect(await processVersion({ db, llm: silent, llmTimeoutMs: 200 }, versionId)).toBe("queued");
    expect((await state(versionId)).error).toMatch(/in time/);
  });
});

describe("leases", () => {
  it("renews while working, so a slow extraction is not taken away", async () => {
    const { versionId } = await newInvoice();
    const slow = fakeLlm(async () => {
      await new Promise((resolve) => setTimeout(resolve, 900));
      // Recovery runs while the model is still answering.
      expect((await recoverStuck(db)).map((r) => r.versionId)).not.toContain(versionId);
      return json(v1);
    });

    expect(await processVersion({ db, llm: slow, leaseMs: 500, renewMs: 100 }, versionId)).toBe("extracted");
  });

  it("stops a dead worker's late result from being written", async () => {
    const { versionId } = await newInvoice();
    const stale = (await claimVersion(db, versionId, 1))!;
    const attemptId = await startAttempt(db, stale, { parsedText: "x", model: "m", prompt: "p" });
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(await recoverStuck(db)).toContainEqual({ versionId, status: "queued" });
    expect(await processVersion({ db, llm: invoiceLlm() }, versionId)).toBe("extracted");

    expect(await renewLease(db, stale)).toBe(false);
    expect(await completeExtraction(db, stale, attemptId, [])).toBe(false);
    expect((await state(versionId)).extractedValues).toHaveLength(5);
  });

  it("takes back a worker that is alive but has run too long", async () => {
    const { versionId } = await newInvoice();
    const claim = (await claimVersion(db, versionId))!;
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(await renewLease(db, claim, { maxRunMs: 10 })).toBe(false);
    expect(await recoverStuck(db, 10)).toContainEqual({ versionId, status: "queued" });
  });

  it("fails a version whose worker keeps dying", async () => {
    const { versionId } = await newInvoice();
    for (const expected of ["queued", "queued", "failed"]) {
      await skipDelay(versionId);
      await claimVersion(db, versionId, 1);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(await recoverStuck(db)).toContainEqual({ versionId, status: expected });
    }
    expect((await state(versionId)).error).toMatch(/after 3 attempts/);
  });
});

describe("a new version while the previous one is still extracting", () => {
  it("finishes both; the older one becomes history", async () => {
    const first = await newInvoice();
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => (release = resolve));
    const slow = fakeLlm(async () => {
      await blocked;
      return json(v1);
    });
    const older = processVersion({ db, llm: slow }, first.versionId);
    const second = (await addVersion(db, first.documentId, fixture("invoice-001.v2")))!;

    expect(await processVersion({ db, llm: invoiceLlm() }, second.versionId)).toBe("extracted");
    release();
    expect(await older).toBe("extracted");
    expect((await state(second.versionId)).extractedValues.every((v) => v.reviews.length === 0)).toBe(true);
  });
});

describe("a review made while the newer version is committing", () => {
  it("is carried over or refused, never silently lost", async () => {
    const seen = { carried: 0, refused: 0 };

    for (let round = 0; round < 30; round++) {
      const first = await newInvoice();
      await processVersion({ db, llm: invoiceLlm() }, first.versionId);
      const target = (await state(first.versionId)).extractedValues.find(
        (v) => v.field === "invoice_number",
      )!;
      const second = (await addVersion(db, first.documentId, fixture("invoice-001.v2")))!;

      // Start the review at a different moment each round.
      const [, outcome] = await Promise.all([
        processVersion({ db, llm: invoiceLlm() }, second.versionId),
        new Promise((resolve) => setTimeout(resolve, round * 3)).then(() =>
          reviewValue(db, target.id, { action: "approve" }),
        ),
      ]);

      const newer = (await state(second.versionId)).extractedValues.find(
        (v) => v.field === "invoice_number",
      )!;
      if (outcome.status === "created") {
        seen.carried++;
        expect(newer.reviews.map((r) => r.carriedFromReviewId)).toEqual([outcome.review.id]);
      } else {
        seen.refused++;
        expect(outcome.status).toBe("superseded");
        expect(newer.reviews).toEqual([]);
      }
    }
    console.log("review race outcomes:", seen);
  });
});
