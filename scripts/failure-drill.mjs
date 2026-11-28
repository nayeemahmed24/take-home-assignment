// Breaks the running Docker stack on purpose and checks that it recovers.
// Uses the real model, so it needs GEMINI_API_KEY in .env and costs a little.
//
//   docker compose up -d --build
//   node scripts/failure-drill.mjs
//
// Documents it creates are titled "drill-..." and removed at the end.
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const API = process.env.API_URL ?? "http://localhost:3001";
const RECOVERY_MS = 180_000;

const sh = (command, env = {}) =>
  execSync(command, { cwd: root, env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"] })
    .toString()
    .trim();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sql = (query) =>
  execSync("docker compose exec -T postgres psql -U docreview -d docreview -tA", {
    cwd: root,
    input: query,
  })
    .toString()
    .trim();

async function request(path, options = {}) {
  // No connection reuse: docker commands block this process, and the server may
  // close an idle connection meanwhile. Reusing it then fails with "other side closed".
  const response = await fetch(API + path, {
    signal: AbortSignal.timeout(15_000),
    ...options,
    headers: { ...options.headers, connection: "close" },
  });
  return { status: response.status, body: await response.json() };
}

async function apiReady() {
  for (let i = 0; i < 120; i++) {
    try {
      if ((await request("/health")).status === 200) return;
    } catch {
      // Not up yet.
    }
    await sleep(1_000);
  }
  throw new Error("The API did not come back");
}

async function upload(title, type = "invoice", file = "invoice-001") {
  const form = new FormData();
  form.append("type", type);
  form.append("title", `drill-${title}`);
  const bytes = Buffer.isBuffer(file) ? file : readFileSync(`${root}/fixtures/documents/${file}.pdf`);
  form.append("file", new Blob([bytes]), "drill.pdf");
  const { status, body } = await request("/documents", { method: "POST", body: form });
  if (status !== 201) throw new Error(`upload failed: ${status} ${JSON.stringify(body)}`);
  return body.id;
}

const version = async (id) => (await request(`/documents/${id}`)).body;

async function until(id, statuses, ms = RECOVERY_MS, every = 1_000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      last = await version(id);
      if (statuses.includes(last.status)) return last;
    } catch {
      // The API may be restarting.
    }
    await sleep(every);
  }
  return last ?? { status: "unknown", values: [] };
}

const facts = (id) => {
  const [values, fields, attempts] = sql(
    `SELECT count(e.id), count(DISTINCT e.field),
            (SELECT count(*) FROM extraction_attempts a JOIN document_versions w ON w.id = a.version_id WHERE w.document_id = '${id}')
       FROM document_versions v LEFT JOIN extracted_values e ON e.version_id = v.id
      WHERE v.document_id = '${id}'`,
  )
    .split("|")
    .map(Number);
  return { values, fields, attempts };
};

const results = [];
function check(name, passed, detail) {
  results.push({ name, passed });
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}  ${detail}`);
}

/** Uploads, waits until a worker is busy with it, then runs `breakIt`. */
async function interrupt(name, breakIt) {
  for (let round = 1; round <= 3; round++) {
    const id = await upload(name);
    const busy = await until(id, ["extracting", "extracted", "failed"], 60_000, 100);
    if (busy.status !== "extracting") continue;
    const started = Date.now();
    await breakIt(id);
    await apiReady();
    const done = await until(id, ["extracted", "failed"]);
    const { values, fields, attempts } = facts(id);
    // One attempt means the model answered before the damage was done: nothing was tested.
    if (done.status === "extracted" && attempts < 2) {
      console.log(`      ${name}: finished before it was interrupted, trying again`);
      continue;
    }
    check(
      name,
      done.status === "extracted" && values === 5 && fields === 5,
      `status=${done.status} values=${values} attempts=${attempts} after ${Math.round((Date.now() - started) / 1000)}s`,
    );
    return id;
  }
  check(name, false, "could not catch the extraction while it was running");
}

const scenarios = {
  async seeded() {
    const ids = ["doc-invoice-001", "doc-lease-001", "doc-report-001"];
    const done = await Promise.all(ids.map((id) => until(id, ["extracted", "failed"])));
    const gaps = done.flatMap((d) => d.values.filter((v) => v.value === null).map((v) => v.field));
    check(
      "seeded documents are extracted",
      done.every((d) => d.status === "extracted") && gaps.join() === "median_household_income",
      `statuses=${done.map((d) => d.status)} gaps=${gaps}`,
    );
  },

  async killWorker() {
    await interrupt("kill the worker mid-extraction", async (id) => {
      sh("docker compose kill worker");
      // Only informative: a dropped request here must not leave the worker stopped.
      const during = await version(id).catch(() => ({ status: "unreadable" }));
      console.log(`      killed; status is ${during.status}`);
      sh("docker compose up -d worker");
    });
  },

  async restartAll() {
    await interrupt("docker compose restart mid-extraction", async () => {
      sh("docker compose restart");
    });
  },

  async flushMidExtraction() {
    await interrupt("FLUSHALL and restart mid-extraction", async () => {
      // Kill first, so the extraction cannot finish while Redis is being flushed.
      sh("docker compose kill worker");
      sh("docker compose exec -T redis redis-cli FLUSHALL");
      sh("docker compose restart");
      sh("docker compose up -d");
    });
  },

  async flushQueued() {
    sh("docker compose stop worker");
    const id = await upload("flush-queued");
    await sleep(1_000);
    sh("docker compose exec -T redis redis-cli FLUSHALL");
    sh("docker compose restart");
    sh("docker compose up -d");
    await apiReady();
    const done = await until(id, ["extracted", "failed"]);
    check("FLUSHALL drops a queued job", done.status === "extracted", `status=${done.status}`);
  },

  async redisDown() {
    sh("docker compose stop redis");
    const started = Date.now();
    const id = await upload("redis-down");
    const took = Date.now() - started;
    sh("docker compose start redis");
    const done = await until(id, ["extracted", "failed"]);
    check(
      "upload while Redis is down",
      took < 3_000 && done.status === "extracted",
      `answered in ${took}ms, status=${done.status}`,
    );
  },

  async twice() {
    const id = await upload("twice");
    await until(id, ["extracted", "failed"]);
    const before = facts(id);
    const versionId = sql(`SELECT id FROM document_versions WHERE document_id = '${id}'`);
    const code = `const { createExtractionProducer } = await import("@docreview/queue");
const p = createExtractionProducer(process.env.REDIS_URL);
await new Promise((r) => setTimeout(r, 500));
for (let i = 0; i < 3; i++) { await p.enqueue("${versionId}"); await new Promise((r) => setTimeout(r, 700)); }
await p.close();`;
    execSync("docker compose exec -T -w /app scheduler node --input-type=module", { cwd: root, input: code });
    const retried = await request(`/documents/${id}/versions/1/retry`, { method: "POST" });
    await sleep(3_000);
    const after = facts(id);
    check(
      "the same version delivered again adds nothing",
      retried.body.status === "extracted" && JSON.stringify(before) === JSON.stringify(after),
      `before=${JSON.stringify(before)} after=${JSON.stringify(after)}`,
    );
  },

  async noKey() {
    sh("docker compose up -d worker", { GEMINI_API_KEY: "" });
    const id = await upload("no-key");
    const failed = await until(id, ["failed", "extracted"], 90_000);
    sh("docker compose up -d worker");
    await sleep(5_000);
    await request(`/documents/${id}/versions/1/retry`, { method: "POST" });
    const done = await until(id, ["extracted", "failed"], 90_000);
    check(
      "a missing key fails visibly, and retry works",
      failed.status === "failed" && /GEMINI_API_KEY/.test(failed.error) && done.status === "extracted",
      `first=${failed.status} (${failed.error}) then=${done.status}`,
    );
  },

  async badPdf() {
    const id = await upload("bad-pdf", "invoice", Buffer.from("%PDF-1.4 damaged"));
    const done = await until(id, ["failed", "extracted"], 90_000);
    check("a damaged PDF is a visible failure", done.status === "failed", `${done.status}: ${done.error}`);
  },

  async databaseRestart() {
    await interrupt("Postgres killed mid-extraction", async () => {
      sh("docker compose kill postgres worker");
      sh("docker compose up -d");
    });
  },

  async reviewFlow() {
    const id = await upload("review-flow");
    const first = await until(id, ["extracted", "failed"]);
    const post = (valueId, body) =>
      request(`/values/${valueId}/review`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    for (const value of first.values) await post(value.id, { action: "approve" });

    const form = new FormData();
    const bytes = readFileSync(`${root}/fixtures/documents/invoice-001.v2.pdf`);
    form.append("file", new Blob([bytes]), "v2.pdf");
    await request(`/documents/${id}/versions`, { method: "POST", body: form });
    const second = await until(id, ["extracted", "failed"]);

    const pending = second.values.filter((v) => v.reviewState === "pending");
    const names = pending.map((v) => v.field).sort().join();
    const { body: progress } = await request(`/documents/${id}/progress`);
    check(
      "revised invoice leaves only the changed values",
      names === "due_date,total_amount" && progress.carriedOver === 3 && progress.pending === 2,
      `pending=${names} carriedOver=${progress.carriedOver}`,
    );
    check(
      "changed values show the previous value and review",
      pending.every((v) => v.previous?.value && v.previous.review?.action === "approved"),
      pending.map((v) => `${v.field}: ${v.previous?.value} -> ${v.value}`).join("; "),
    );
    const old = await post(first.values[0].id, { action: "approve" });
    const { body: history } = await request(`/documents/${id}/versions/1`);
    check(
      "version 1 is read-only history",
      old.status === 409 && history.values.every((v) => v.reviews.length === 1),
      `old review=${old.status}, reviews kept=${history.values.length}`,
    );
  },

  async newVersionMidExtraction() {
    const id = await upload("overlap");
    const busy = await until(id, ["extracting", "extracted"], 60_000, 100);
    const form = new FormData();
    const bytes = readFileSync(`${root}/fixtures/documents/invoice-001.v2.pdf`);
    form.append("file", new Blob([bytes]), "v2.pdf");
    const accepted = await request(`/documents/${id}/versions`, { method: "POST", body: form });
    const current = await until(id, ["extracted", "failed"]);
    let older;
    for (let i = 0; i < 60; i++) {
      ({ body: older } = await request(`/documents/${id}/versions/1`));
      if (older.status === "extracted") break;
      await sleep(1_000);
    }
    check(
      "new version while the previous one is extracting",
      accepted.status === 201 && current.version === 2 && current.status === "extracted" && older.status === "extracted",
      `v1 was ${busy.status} at upload; v1=${older.status} v2=${current.status}`,
    );
  },

  async nothingLost() {
    sql(`INSERT INTO reviews (value_id, action, note)
         SELECT e.id, 'approved', 'drill-marker' FROM extracted_values e
           JOIN document_versions v ON v.id = e.version_id
           JOIN documents d ON d.id = v.document_id WHERE d.title LIKE 'drill-%'`);
    const snapshot = () =>
      sql(`SELECT md5(string_agg(x, ',' ORDER BY x)) || ' ' || count(*) FROM (
             SELECT 'e' || id || coalesce(value, '') || coalesce(evidence, '') AS x FROM extracted_values
             UNION ALL SELECT 'r' || id || value_id || action::text FROM reviews
             UNION ALL SELECT 'v' || id || status::text || coalesce(error, '') FROM document_versions) rows`);
    const before = snapshot();
    sh("docker compose exec -T redis redis-cli FLUSHALL");
    sh("docker compose restart");
    await apiReady();
    await sleep(15_000);
    const after = snapshot();
    check("FLUSHALL and restart lose nothing", before === after, `rows=${before.split(" ")[1]}`);
  },
};

/** `docker compose up` must always work, so its failing is a failure of its own. */
async function restore(after) {
  try {
    sh("docker compose up -d");
    await apiReady();
  } catch (error) {
    check(`stack starts again after ${after}`, false, error.message.split("\n").slice(-3).join(" ").trim());
  }
}

function cleanUp() {
  const mine = "SELECT id FROM documents WHERE title LIKE 'drill-%'";
  const versions = `SELECT id FROM document_versions WHERE document_id IN (${mine})`;
  const values = `SELECT id FROM extracted_values WHERE version_id IN (${versions})`;
  sql(`BEGIN;
       DELETE FROM reviews WHERE value_id IN (${values});
       DELETE FROM extracted_values WHERE version_id IN (${versions});
       DELETE FROM extraction_attempts WHERE version_id IN (${versions});
       DELETE FROM document_versions WHERE document_id IN (${mine});
       DELETE FROM documents WHERE title LIKE 'drill-%';
       COMMIT;`);
  // Reviews the drill added to documents it did not create.
  sql("DELETE FROM reviews WHERE note = 'drill-marker'");
}

const only = process.argv.slice(2);
try {
  await apiReady();
  for (const [name, run] of Object.entries(scenarios)) {
    if (only.length > 0 && !only.includes(name)) continue;
    try {
      await run();
    } catch (error) {
      // fetch hides the network reason in `cause`.
      const cause = error.cause ? ` (${error.cause.code ?? ""} ${error.cause.message})` : "";
      check(name, false, `${error.message}${cause}`);
    }
    // A scenario that stopped half way must not break the ones after it.
    await restore(name);
  }
} finally {
  await restore("end of run");
  cleanUp();
}
const failed = results.filter((r) => !r.passed).length;
console.log(`\n${results.length - failed} of ${results.length} scenarios passed`);
process.exit(failed === 0 ? 0 : 1);
