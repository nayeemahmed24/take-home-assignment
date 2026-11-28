# CLAUDE.md

Take-home: PDF upload → LLM extraction → human review → re-extraction with review carry-over.
Requirements: `README.md` (the brief). Design: `DECISIONS.md`. Behaviour: `docs/SPEC.md`. Structure: `docs/ARCHITECTURE.md`. Work: `docs/TASKS.md`, one task at a time. Deadline: 2026-11-28 23:59 UTC.

## Stack

TypeScript, pnpm workspaces, Turborepo, Express, BullMQ, Redis, Postgres, Prisma, Next.js (React), Docker Compose, Gemini for extraction. Layout is in `DECISIONS.md`.

## Rules

- Never keep a value whose evidence is not verified against that version's parsed text. Store a gap with a reason.
- Postgres is the system of record. Nothing a user can see lives only in Redis.
- Extraction is idempotent: lease token on commit, unique (version_id, field).
- Never delete earlier versions, values or reviews.
- Uploads never wait for the LLM.
- `packages/core` has no IO. Write its tests first.
- If the code must differ from `DECISIONS.md`, say so and update the file.
- Secrets live in `.env` only. Never print or commit them: session logs are published.

## Working order

Skeleton with `docker compose up` → core logic with tests → API and worker → UI → failure testing → README and submission.
Verify each step by running it before moving on.

## Commands

| Command | Does |
|---|---|
| `pnpm install` | Install dependencies |
| `pnpm check` | Build, lint, typecheck and test through Turborepo |
| `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm test` | One task |
| `pnpm test:integration` | API, worker and scheduler against a throwaway Postgres on port 55432 |
| `pnpm test:live` | Same database, real Gemini calls (reads `.env`, costs a little) |
| `node scripts/failure-drill.mjs [scenario...]` | Break the running stack and check recovery (real Gemini calls) |
| `pnpm --filter @docreview/web dev` | Next.js dev server (build packages first) |
| `docker compose up --build` | Start everything: web on 3000, API on 3001 |
| `docker compose exec redis redis-cli FLUSHALL` | Flush Redis |
| `docker compose down -v` | Stop and delete the database |

Never run `docker compose config` without `-q`: it prints the API key.

TypeScript stays on 6.0: `typescript-eslint` does not support 7. Prisma is pinned to 7.10.1: the `latest` tag of `prisma` is a release candidate.

Schema changes: edit `packages/db/prisma/schema.prisma` and add a new folder under `prisma/migrations`. Check constraints are hand-written SQL in the migration. The `migrate` service applies migrations and seeds on every start.
