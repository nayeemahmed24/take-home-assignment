import { claimVersion, createDb, createDocument } from "@docreview/db";
import { testDatabaseUrl } from "@docreview/db/testing";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { tick } from "../src/tick.js";

const db = createDb(testDatabaseUrl("scheduler"));
afterAll(() => db.$disconnect());

// A pass looks at every row, so each test starts from an empty test database.
beforeEach(async () => {
  await db.$executeRawUnsafe("TRUNCATE documents CASCADE");
});

const queued = async (nextRunAt = new Date(0)) => {
  const { versionId } = await createDocument(db, {
    type: "invoice",
    title: "t",
    file: new TextEncoder().encode("%PDF-1.4"),
  });
  await db.documentVersion.update({ where: { id: versionId }, data: { nextRunAt } });
  return versionId;
};

const update = (id: string, data: Parameters<typeof db.documentVersion.update>[0]["data"]) =>
  db.documentVersion.update({ where: { id }, data });

const pass = async (options: Partial<Parameters<typeof tick>[0]> = {}) => {
  const sent: string[] = [];
  const report = await tick({ db, enqueue: async (id) => void sent.push(id), ...options });
  return { ...report, sent };
};

describe("tick: dropped jobs", () => {
  it("queues a version that has been waiting, as after FLUSHALL", async () => {
    const id = await queued();
    expect((await pass()).sent).toEqual([id]);
  });

  it("leaves a fresh version alone: its job is probably on the way", async () => {
    await queued(new Date());
    expect((await pass()).sent).toEqual([]);
  });

  it("leaves a retry alone until it is due", async () => {
    await queued(new Date(Date.now() + 60_000));
    expect((await pass()).sent).toEqual([]);
  });

  it("never restarts finished or failed versions", async () => {
    await update(await queued(), { status: "extracted" });
    await update(await queued(), { status: "failed", error: "x" });
    expect(await pass()).toMatchObject({ sent: [], recovered: [] });
  });
});

describe("tick: stuck work", () => {
  it("leaves a healthy extraction alone", async () => {
    const id = await queued();
    await claimVersion(db, id);
    expect(await pass()).toMatchObject({ sent: [], recovered: [] });
  });

  it("requeues an expired lease and sends it at once", async () => {
    const id = await queued();
    await claimVersion(db, id);
    await update(id, { leaseExpiresAt: new Date(0) });
    const report = await pass();

    expect(report.recovered).toEqual([{ versionId: id, status: "queued" }]);
    expect(report.sent).toEqual([id]);
    expect(await db.documentVersion.findUnique({ where: { id }, select: { status: true, leaseToken: true } })).toEqual({ status: "queued", leaseToken: null });
  });

  it("requeues work that has run too long despite a live lease", async () => {
    const id = await queued();
    await claimVersion(db, id);
    await update(id, { startedAt: new Date(Date.now() - 6 * 60_000) });
    expect((await pass()).recovered).toEqual([{ versionId: id, status: "queued" }]);
  });

  it("marks it failed, visibly, once the attempts are used up", async () => {
    const id = await queued();
    await claimVersion(db, id);
    await update(id, { attempts: 3, leaseExpiresAt: new Date(0) });
    const report = await pass();

    expect(report.recovered).toEqual([{ versionId: id, status: "failed" }]);
    expect(report.sent).toEqual([]);
    expect((await db.documentVersion.findUnique({ where: { id }, select: { error: true } }))?.error).toMatch(/3 attempts/);
  });
});

describe("tick: Redis trouble", () => {
  const down = async () => {
    throw new Error("Redis is down");
  };

  it("reports the failure and tries again on the next pass", async () => {
    const id = await queued();
    expect(await pass({ enqueue: down })).toMatchObject({ enqueued: [], failedToEnqueue: [id] });
    expect((await pass()).sent).toEqual([id]);
  });

  it("still recovers stuck work", async () => {
    const id = await queued();
    await claimVersion(db, id);
    await update(id, { leaseExpiresAt: new Date(0) });
    expect((await pass({ enqueue: down })).recovered).toHaveLength(1);
  });

  it("does not hang when queuing never answers", async () => {
    await queued();
    const report = await pass({ enqueue: () => new Promise(() => {}), enqueueTimeoutMs: 100 });
    expect(report.failedToEnqueue).toHaveLength(1);
  });
});
