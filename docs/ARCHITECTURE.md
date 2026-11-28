# Architecture

How the parts fit. Schema, job states and carry-over rules are in `DECISIONS.md`.

## Components

```mermaid
flowchart LR
  web[web: Next.js] -->|/api| api[api: Express]
  api --> pg[(Postgres)]
  api -->|enqueue| redis[(Redis / BullMQ)]
  redis --> worker[worker]
  worker --> pg
  worker --> gemini[Gemini API]
  scheduler[scheduler] --> pg
  scheduler -->|re-enqueue| redis
```

## Extraction flow

1. `api` saves the document and a `queued` version in one transaction, then enqueues the version id.
2. `worker` claims the version (lease). If the claim fails, it does nothing.
3. It parses the PDF, saves the text and records an attempt with the prompt.
4. It calls Gemini and saves the raw response.
5. `core` validates evidence and values, and works out carry-over.
6. One transaction locks the document, checks the lease, writes values and carried reviews, and sets `extracted`.

## Repository

```
apps/
  api/        HTTP only: validate, call db, enqueue
  worker/     parse, call LLM, commit
  scheduler/  find stuck or dropped work
  web/        screens only
packages/
  core/       pure logic: evidence, normalization, carry-over
  contracts/  Zod schemas and shared types
  db/         Prisma schema, migrations, seed, state transitions
  queue/      queue name, job shape, enqueue helper
fixtures/
```

## Dependency rules

| Package | May import |
|---|---|
| `core` | `contracts` |
| `contracts` | Nothing internal |
| `db` | `core`, `contracts` |
| `queue` | `contracts` |
| `api` | `db`, `queue`, `contracts` |
| `worker` | `core`, `db`, `queue`, `contracts` |
| `scheduler` | `db`, `queue` |
| `web` | `contracts` |

State changes (claim, commit, retry, requeue) live only in `db`, so every app follows the same rules.

## Build and run

- Turborepo tasks: `build` (after dependencies build), `lint`, `typecheck`, `test`.
- Tests: Vitest. Pure tests for `core` and `contracts` (`pnpm test`); integration tests of the API and state transitions against a real Postgres from `docker-compose.test.yml` (`pnpm test:integration`).
- One multi-stage Dockerfile, with a target per app.
- Compose order: `postgres` and `redis` healthy, then `migrate` completes, then `api`, `worker`, `scheduler`, then `web`. `migrate` allows 30s to connect and retries five times, because nothing else starts if it fails.
- Postgres and Redis each use a named volume, so data survives restarts and `docker compose down`. `down -v` deletes both.
- Redis writes an append-only file. This is a convenience: recovery never depends on Redis data.

## Configuration

Settings are passed in when containers start, so one image runs in any environment. Compose reads `.env` from the repo root and gives each service only the variables it needs. No secret is built into an image. The exception to runtime settings is `API_URL`, which Next.js fixes at build time.

| Variable | Used by |
|---|---|
| `DATABASE_URL` | api, worker, scheduler, migrate |
| `REDIS_URL` | api, worker, scheduler |
| `GEMINI_API_KEY`, `LLM_MODEL` | worker |
| `API_URL` | web, read at build time |
| `API_PORT`, `WEB_PORT` | host ports, default 3001 and 3000 |

Compose supplies defaults for everything except the Gemini key. Only `web` and `api` publish host ports; reach Postgres and Redis with `docker compose exec`.
