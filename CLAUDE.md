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
| `pnpm --filter @docreview/web dev` | Next.js dev server (build packages first) |

TypeScript stays on 6.0: `typescript-eslint` does not support 7.
