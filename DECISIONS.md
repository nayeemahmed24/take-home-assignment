# Design decisions

The brief is in `docs/brief.md`. `README.md` summarizes these decisions.

## What the fixtures show

- `median_household_income` is not in the market report. It must come out as a gap.
- Invoice v2 changes `due_date` and `total_amount`. The other three fields must carry over.
- Invoice v2 contains the issue date twice (header and the "supersedes" note), so a bare quote can be ambiguous.
- Lease sentences wrap across lines, so evidence matching must tolerate whitespace.

## Stack and layout

| Path | Contents |
|---|---|
| `apps/api` | Express, upload and review endpoints |
| `apps/worker` | BullMQ consumer, runs extractions |
| `apps/scheduler` | Finds stuck or dropped work and re-queues it |
| `apps/web` | Next.js (React), UI only; proxies `/api` to the Express API |
| `packages/core` | Pure logic: evidence validation, normalization, carry-over. No IO |
| `packages/db` | Prisma schema, migrations, seed, state transitions |
| `packages/contracts` | Zod schemas shared by API and web |
| `packages/queue` | Queue name, job shape and enqueue helper |

pnpm workspaces and Turborepo. Compose services: `postgres`, `redis`, `migrate` (one-shot: migrate and seed), `api`, `worker`, `scheduler`, `web`.

## Schema

| Table | Key columns | Rule |
|---|---|---|
| `documents` | id, type, title | |
| `document_versions` | document_id, version_no, file (bytea), parsed_text, status, attempts, next_run_at, started_at, lease_token, lease_expires_at, error | unique (document_id, version_no) |
| `extraction_attempts` | version_id, model, prompt, raw_response, outcome, error | one row per LLM run |
| `extracted_values` | version_id, field, value, evidence, gap_reason, previous_value_id | unique (version_id, field) |
| `reviews` | value_id, action, corrected_value, note, carried_from_review_id | append-only, latest wins |

PDFs and parsed text are stored in Postgres: one transactional system of record, and version N is always checked against version N's text.

The database enforces the main rules itself, through check constraints in the first migration: a value has evidence or else is a gap with a reason; a correction has a corrected value; an `extracting` version has a lease. Review ids are sequential, so "latest wins" never depends on timestamps.

## API

In addition to the endpoints in the brief:

| Endpoint | Returns |
|---|---|
| `GET /documents/:id/versions/:n` | Version n's status and error, its values with evidence or gap reason, and their reviews |

It works for any version, old or current, and returns 404 if the document or version does not exist. It only reads.

## 1. Corrections: annotation, not replacement

The extracted value never changes. A correction is a review row beside it. Effective value = corrected value if present, else extracted value. This keeps the audit trail and shows what the model got wrong. A gap can be approved ("confirmed absent") or corrected (reviewer supplies the value).

## 2. Evidence validation

1. The quote must appear in this version's parsed text. Only whitespace runs are treated as equal; case and punctuation are strict.
2. The stored evidence is the exact substring of the parsed text, not the model's copy.
3. The value must also be supported by the quote (the same number, date or string after normalization). A real quote with an invented value is still a hallucination.
4. Any failure stores `value: null` with a reason.

A match may not cut a word or number in half, or drop a minus sign: `$5,230.2` is not evidence found in `$5,230.29`, even though those characters appear there. Rule 1 alone would accept it.

Known limit: strictness can create false gaps. A word hyphenated across a line break, or a straight quote mark where the PDF has a curly one, will not match.

How "supported by the quote" works, per field type:

| Type | Supported when | Stored as |
|---|---|---|
| string | The quote spells it, ignoring case | The document's own characters |
| money | The same amount is in the quote | Two or more decimals, `2350.00` |
| number | The same digits are in the quote | `24` |
| percent | The quote shows that number with `%` or "percent" | `4.2` |
| date | The same calendar date is in the quote | `2025-03-01` |

Digits inside codes (`SD-400`, `Q3`) do not count as numbers. A rejected answer becomes a gap whose reason shows what the model claimed.

Known limits: numbers written only in words, ambiguous dates such as `3/4/2025`, and "a decrease of 2%" for a value of `-2` become gaps. A quote with several numbers supports any of them, and part of a hyphenated string can pass, so the reviewer still has to read the quote.

## 3. Review carry-over

Compare with the nearest earlier version that extracted successfully. Older versions are never searched, and failed ones are skipped. Carry the review only if **all** hold:

- both values are non-gaps;
- the new normalized value equals the previous extracted value;
- the previously reviewed quote still appears in the new text (whitespace-insensitive);
- if that quote appears more than once, the new quote overlaps one of the occurrences.

A unique old quote carries over even if the model quotes a different passage on the second run. A carried value stores the reviewed quote, as it appears in the new text, as its evidence. Anything else is pending, with the previous value and review shown beside it. Gaps never carry over, because there is no evidence to compare.

Requiring the same value is stricter than the brief, which mentions only evidence: if the model returns something different from an unchanged passage, a person should look.

A carried review is a new row pointing to its source. Progress buckets are exclusive: pending, approved, corrected, carried over.

Why the nearest version only: it is easy to explain, and searching all older versions could revive an outdated approval.

Known limits:

- If the surrounding wording changes meaning while the quote and value stay identical, the review carries over. The prompt asks for quotes that include the label to narrow this.
- A value that changes and then changes back (v1 approved, v2 differs, v3 matches v1) is pending if v2 finishes first. If v3 finishes first, it compares with v1 and can carry over.
- A gap in one version breaks the chain: the next version needs review even if it matches an older one.
- If the model returns a different extent of a name on the second run, such as dropping "LLC", the value differs and needs a needless review.

## 4. New version while the previous one is extracting: accept it

The newest upload is the current version. The older run finishes and is kept as read-only history. No cancellation logic; the cost is at most one wasted LLM call.

Reviews are accepted only on the newest **extracted** version, so v1 stays reviewable while v2 runs or if v2 fails. Review and extraction commit both lock the document row, so a review made during extraction is either carried over or rejected with 409, never lost.

## 5. Queue, state and recovery

BullMQ on Redis is the queue. State lives in Postgres on each document version. Redis only delivers "please process version X".

| State | Meaning | Moves to |
|---|---|---|
| `queued` | Waiting for a worker | `extracting` |
| `extracting` | Being processed by the worker holding the lease | `extracted`, `queued` (retry), `failed` |
| `extracted` | Done | Final |
| `failed` | Gave up, reason stored | `queued` on manual retry |

- **Upload:** commit the version as `queued`, then enqueue without blocking the response. A failed enqueue is not an error.
- **Claim:** one conditional UPDATE moves `queued` to `extracting` with a new lease token. The lease lasts 60s and the worker renews it every 10s.
- **Commit:** one transaction checks the lease token, inserts values, applies carry-over and sets `extracted`. A stale worker writes nothing.

### Scheduler

A separate service. At startup and every 10s it reads Postgres:

| Finds | Meaning | Action |
|---|---|---|
| `queued`, due, waiting over 30s | Job may be dropped | Enqueue again |
| `extracting`, lease expired | Worker died | Requeue, or `failed` after 3 attempts |
| `extracting` for over 5 minutes | Worker alive but stuck | Same, and the old lease stops working |

It never restarts `extracted` or `failed` versions. This covers crashes, failed enqueues and `FLUSHALL`. It is a plain timer, not a BullMQ repeatable job, so a flush cannot remove it.

- **Retries:** attempts are counted in Postgres at claim time. After an error the version waits until `next_run_at`; after 3 attempts it is `failed`.
- **Timeout:** each LLM call is limited to 60s.
- **Not retried:** an unreadable PDF, no extractable text, a missing key or a rejected request fail at once, since another attempt would not help.
- **Recovery time:** a killed worker's version completes after about 75s (60s lease plus the next scheduler pass).
- **Duplicates:** job id = version id (removed when finished), the lease, and unique (version_id, field). Extracting an `extracted` version is a no-op.

## 6. Status updates: polling

Poll every 2s while anything is `queued` or `extracting`, otherwise on demand. One reviewer and a few documents do not justify SSE or WebSockets.

## 7. LLM

Gemini through the `@google/genai` SDK with structured output (JSON schema). The key is `GEMINI_API_KEY`; the model is set by `LLM_MODEL` and defaults to `gemini-3.8-flash`. The model is pinned rather than `gemini-flash-latest`, so behaviour does not change underneath us. The provider sits behind one interface, so tests use a fake. A missing key or provider error leaves the version `failed` and retryable; rate-limit errors are retried with backoff. PDFs without extractable text fail with that reason (no OCR).

## Cut order if time runs short

Deployment, quote highlighting, streaming, visual polish.

## At 10,000 documents (for the README)

Move files to object storage, paginate lists, rate-limit LLM calls, scale workers horizontally, index the scheduler's queries and process them in batches.
