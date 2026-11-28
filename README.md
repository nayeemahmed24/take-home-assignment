# Document review

PDFs go in, Gemini extracts values, and a person reviews each value beside the passage it came from. When a revised document arrives, reviews whose evidence did not change are carried over.

**Live demo:** https://189-31-40-106.sslip.io/

The assignment brief is in [docs/brief.md](docs/brief.md).

## Run it

You need Docker and a [Gemini API key](https://aistudio.google.com/apikey).

```sh
cp .env.example .env      # then set GEMINI_API_KEY in .env
docker compose up
```

The first start builds the images and takes a few minutes. It runs the migrations and loads version 1 of the three sample documents.

| Address | What |
|---|---|
| http://localhost:3000 | Review UI |
| http://localhost:3001 | API |

Ports can be changed with `WEB_PORT` and `API_PORT`. Without a key, documents show `failed` with that reason; set the key, run `docker compose up -d`, and press **Retry**.

### What to click first

1. Open **Invoice — Meridian Office Supplies**.
2. Correct one value, adding a note, and approve the other four.
3. Under **Upload a new version**, choose `fixtures/documents/invoice-001.v2.pdf`.
4. Only the due date and total amount need review. They are highlighted beside their old values; the other three are carried over, including your correction.
5. Switch to **v1**: it is read-only history.
6. Open the market report: `median_household_income` is not in the document, so it is a gap with a reason.

## Monorepo

pnpm workspaces and Turborepo. `build`, `lint`, `typecheck` and `test` run through `turbo.json`, dependencies first, with caching.

| Path | Contents | May import |
|---|---|---|
| `packages/contracts` | Zod schemas for the API, fields and model output | nothing internal |
| `packages/core` | Evidence checks, value normalization, carry-over. No IO | contracts |
| `packages/db` | Prisma schema, migrations, seed, **every state change** | core, contracts |
| `packages/queue` | BullMQ producer and consumer | contracts |
| `apps/api` | Express: validate, call `db`, enqueue | db, queue, contracts |
| `apps/worker` | Parse the PDF, call Gemini, commit | core, db, queue, contracts |
| `apps/scheduler` | Recover stuck and dropped work | db, queue |
| `apps/web` | Next.js review UI, proxying `/api` to the API | contracts |

The boundaries follow risk. The rules that must be right are pure functions in `core`, tested without infrastructure; a lint rule stops it importing IO. State transitions live only in `db`, so the API, worker and scheduler cannot disagree about them. More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## API

| Endpoint | Purpose |
|---|---|
| `POST /documents` | Upload a PDF: multipart `type`, `file`, optional `title` |
| `POST /documents/:id/versions` | Upload a revision |
| `GET /documents/:id` | Current version, status and values |
| `GET /documents/:id/versions/:n` | Any version, with its values and reviews |
| `GET /documents/:id/progress` | Pending, approved, corrected and carried-over counts |
| `POST /values/:id/review` | `{"action":"approve"}` or `{"action":"correct","value":"…","note":"…"}` |
| `GET /documents` | List (added for the UI) |
| `POST /documents/:id/versions/:n/retry` | Retry a failed version (added) |

Request and response shapes are in `packages/contracts`.

## Schema

```
documents 1─* document_versions 1─* extracted_values 1─* reviews
                              1─* extraction_attempts
```

| Table | Holds |
|---|---|
| `documents` | Type and title |
| `document_versions` | One upload: the PDF, its parsed text, and the job state (status, attempts, lease, error) |
| `extracted_values` | One field of one version: a value with its evidence, **or** a gap with a reason; a link to the previous version's value |
| `reviews` | Append-only approvals and corrections; a carried review points to its source |
| `extraction_attempts` | Prompt, raw response, model and outcome of every run |

- **Values belong to a version,** so older versions and their reviews are never touched, and evidence for version N is always checked against version N's text.
- **Reviews sit beside values.** A correction never overwrites what was extracted. The review with the highest id is in force.
- **The database enforces the rules:** unique `(version_id, field)`; check constraints for "value with evidence or gap with reason", "a correction has a value" and "an extracting version has a lease".

## How extraction is coordinated

**Postgres holds all state. Redis only says "please process version X".** The job carries an id and nothing else.

```
upload ─> queued ─> extracting ─> extracted
            ^            │
            └── retry ───┴──> failed ──(Retry)──> queued
```

1. The API saves the version as `queued`, then enqueues without waiting. An upload never waits for Redis or the model.
2. A worker claims it with one conditional `UPDATE`, taking a 60s **lease** that it renews every 10s.
3. It parses the PDF, stores the prompt, calls Gemini (60s limit), stores the raw response and validates it.
4. One transaction locks the document, checks the lease token, writes values and carried reviews, and sets `extracted`.

The **scheduler** is a plain timer that reads Postgres every 10s. It re-enqueues versions that have been due for 30s, and takes back versions whose lease expired or that have run for 5 minutes.

| Failure | What happens |
|---|---|
| Worker dies mid-extraction | The lease expires and the version is requeued; it completes after about 75s |
| Worker hangs | Taken back after 5 minutes; its late result is rejected by the lease token |
| Redis down during upload | The upload succeeds; the scheduler enqueues it later |
| `FLUSHALL` | Nothing is lost: the queue is rebuilt from Postgres |
| Crash while saving values | The transaction rolls back; nothing partial is stored |
| Duplicate delivery or double Retry | Only a `queued` version can be claimed; unique constraint as a backstop |
| Temporary model error | Up to 3 attempts with a delay, then `failed` |
| Unreadable PDF, no key, rejected request | `failed` at once with the reason |

## Decisions the brief left open

| Question | Choice | Why, and the cost |
|---|---|---|
| Replace or annotate a value? | Annotate | Keeps what the model said and who changed it. Readers use the effective value |
| What counts as verbatim evidence? | Exact text; only whitespace may differ; no cutting a word or number | Lines wrap in PDFs. Strictness can create false gaps |
| Is a real quote enough? | No: the quote must also state the value | Catches invented values with genuine quotes |
| When does a review carry over? | Same normalized value **and** the reviewed quote still present; if it repeats, the new quote must overlap one occurrence | Survives moved text and a different quote from the model. Stricter than evidence alone: a different value needs a person |
| Compare with which version? | The nearest earlier extracted one | Easy to explain; never revives an old approval |
| New version during extraction? | Accept it; the older run finishes as history | Nothing to cancel; at most one wasted call |
| Which version can be reviewed? | The newest extracted one; others answer 409 | The document lock means a review is carried or refused, never lost |
| Live status | Poll every 2s while something is in progress | Enough for a few reviewers; no streaming connections |
| PDFs | Stored in Postgres | One transactional system of record |
| Model | Gemini with a response schema, `LLM_MODEL` (default `gemini-3.8-flash`) | Pinned, so behaviour does not change underneath |

Known limits of carry-over and evidence checks are listed in [DECISIONS.md](DECISIONS.md).

## Tests

Node 22.13 or later and pnpm 9.

```sh
pnpm install
pnpm check               # build, lint, typecheck, unit tests
pnpm test:integration    # real Postgres in Docker (port 55432)
pnpm test:live           # real Gemini calls, reads .env
node scripts/failure-drill.mjs   # breaks the running stack and checks recovery
```

The tests concentrate on what is most likely to break: evidence matching, carry-over, duplicate and stale workers, the race between a review and a new version, recovery, and the sample documents against the real model.

## Cut for time, and next

- **Quote highlighting** inside the full document text.
- **Graceful shutdown:** a restart waits for the lease to expire instead of releasing it.
- **Authentication** and recording who reviewed.
- **CI.**
- The document list runs one progress query per document and is not paginated.
- API and worker images carry development tooling and could be much smaller.
- No OCR, rate limiting, metrics or structured logs.

Next, in order: CI, graceful shutdown, the list query and pagination, authentication, quote highlighting.

## At 10,000 documents

- Move PDFs to object storage and expire old raw responses.
- Paginate the list and compute progress in one aggregate query.
- Run more workers, with a shared rate limit and cost budget for the model.
- Add partial indexes on queued and extracting versions, and process the scheduler's work in claimed batches.
- Use a connection pooler, and push status changes instead of polling.
