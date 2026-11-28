# Spec

What the app does. The brief (`docs/brief.md`) wins if the two differ. Reasons are in `DECISIONS.md`.

## User flows

1. **Upload:** pick a type and a PDF. The document appears at once as `queued`.
2. **Wait:** status moves to `extracting`, then `extracted` or `failed`.
3. **Review:** read each value beside its quote, then approve or correct it.
4. **Revise:** upload a new version. Unchanged reviews carry over; the rest are pending, with the previous value shown.
5. **Recover:** retry a `failed` version.

## Document types and fields

Taken from `fixtures/expected-fields.json`: `invoice`, `lease`, `market_report`.

| Field type | Stored as |
|---|---|
| string | Trimmed text |
| date | `YYYY-MM-DD` |
| money | Decimal string, such as `5230.29` |
| number | Decimal string |
| percent | Decimal string without `%` |

## API

| Endpoint | Input | Success | Errors |
|---|---|---|---|
| `GET /documents` | | List with current version, status, progress | |
| `POST /documents` | multipart `type`, `file`, optional `title` | 201 id, version 1, status | 400 |
| `POST /documents/:id/versions` | multipart `file` | 201 id, version n, status | 400, 404 |
| `GET /documents/:id` | | Current version, status, values once ready, latest extracted version number | 404 |
| `GET /documents/:id/versions/:n` | | Status, error, values, reviews | 404 |
| `POST /documents/:id/versions/:n/retry` | | `failed` becomes `queued`; other states are returned unchanged | 404 |
| `POST /values/:id/review` | `action`: `approve` or `correct`; `value` (required to correct), `note` | 201 review | 400, 404, 409 |
| `GET /documents/:id/progress` | | Current version number and pending, approved, corrected, carried-over counts | 404 |

`GET /documents` and `retry` are additions to the brief.

Request and response shapes are Zod schemas in `packages/contracts`. Errors are `{ "error": { "code", "message" } }`, with code `invalid_request`, `not_found`, `version_superseded` or `internal`.

## Rules

- Accept PDF files only, up to 10 MB.
- Simultaneous uploads to one document get consecutive version numbers (document row lock).
- A value without verified evidence is a gap with a reason.
- Reviews are accepted only on the newest extracted version (otherwise 409).
- The latest review of a value wins. Earlier reviews are kept.
- A corrected value must be valid for its field type.

## Screens

| Screen | Shows |
|---|---|
| Document list | Title, type, version, status, progress, upload form |
| Document detail | Pending items first; each value with its quote or gap reason; approve and correct; previous value and review when changed; carried-over badge; version switcher; upload new version; retry |

## Out of scope

Authentication, OCR for scanned PDFs, multiple reviewers, deleting documents. Deployment only if time remains.

## Acceptance checklist

- [x] `docker compose up` on empty volumes migrates, seeds version 1 of three documents and starts everything
- [x] `turbo` runs build, test and lint
- [x] Upload responds without waiting for the LLM
- [x] Each value has a quote found in that version's text, or is a gap with a reason
- [x] `median_household_income` is a gap
- [x] Revised invoice (after reviewing all v1 values): only `due_date` and `total_amount` are pending
- [x] Old versions and reviews can still be read
- [x] Restart or kill mid-extraction: completes or is retryable
- [x] `FLUSHALL` and restart: nothing saved is lost, nothing is stuck
- [x] Extracting a version twice creates no duplicates
- [x] LLM or parsing error shows `failed` and can be retried
- [x] Upload v2 while v1 is extracting behaves as documented
- [x] Prompt and raw response are stored for each attempt
- [ ] Reviewer sees what needs attention within five seconds
