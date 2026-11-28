# Tasks

One task at a time. A task is done only when its check has been run and passes. Times are estimates in UTC; the deadline is 2026-11-28 23:59.

| # | Task | Done when | Est. |
|---|---|---|---|
| **M1** | **Skeleton** | | |
| [x] T1 | Monorepo: pnpm, Turborepo, TypeScript, lint, test | `pnpm check` passes | 30m |
| [x] T2 | Dockerfile and Compose with placeholder apps | `docker compose up` shows all services healthy | 60m |
| [x] T3 | Prisma schema, migration, seed | Three documents seeded; running twice adds nothing | 45m |
| **M2** | **Core logic, tests first** | | |
| [x] T4 | `contracts`: shared schemas | Typecheck passes | 20m |
| [x] T5 | Evidence matching | Tests: line wraps, wrong case, invented quote | 45m |
| [x] T6 | Value normalization and support check | Tests use every fixture field | 60m |
| [x] T7 | Carry-over | Tests: revised invoice, repeated quote, gaps | 45m |
| **M3** | **Extraction** | | |
| [x] T8 | API: upload, new version, read endpoints, progress | Requests return the shapes in `SPEC.md` | 75m |
| [x] T9 | Queue and worker: claim, parse, commit, fake LLM | Upload reaches `extracted`; second run adds nothing | 90m |
| [x] T10 | Gemini provider, prompt, attempt log | All four sample PDFs extract; income is a gap | 45m |
| [x] T11 | Scheduler, retries, retry endpoint | Killed worker and `FLUSHALL` both recover | 45m |
| [x] T12 | Review endpoint with locking and carried reviews | Integration test: v1 review, v2 upload, 409 on old value | 45m |
| **M4** | **UI** | | |
| [x] T13 | Document list and upload | Status updates while extracting | 45m |
| [x] T14 | Detail: values, quotes, gaps, approve, correct | Full review works in the browser | 90m |
| [x] T15 | Changed and carried-over values, version switcher | Revised invoice shows two pending values | 30m |
| **M5** | **Ship** | | |
| [ ] T16 | Failure testing from a fresh clone | Every item in the `SPEC.md` checklist ticked | 75m |
| [ ] T17 | Project README; move the brief to `docs/brief.md` | Covers every point in brief section 7 | 45m |
| [ ] T18 | Video, session logs, submission | All links open in a private window | 60m |

Total: about 16 hours.

## Checkpoints

| By (UTC) | Reached |
|---|---|
| 09:00 | M1 and T4 |
| 12:00 | M2 |
| 16:30 | M3 |
| 19:30 | M4 |
| 21:00 | Stop adding features |
| 23:00 | Submitted |

## If a checkpoint slips by an hour

Cut in this order: deployment, quote highlighting, version switcher (the endpoint stays), visual polish.
Never cut: evidence validation, recovery, idempotency, carry-over, their tests, one-command startup, README.

## Loop for each task

1. State what will change.
2. Write tests first for `core`.
3. Implement.
4. Run the check and show the result.
5. You review and ask questions.
6. Commit, if you have approved commits.
7. Tick the box.
