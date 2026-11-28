# One build stage for the whole monorepo, then one small target per service.
FROM node:22-bookworm-slim AS base
ENV NEXT_TELEMETRY_DISABLED=1 TURBO_TELEMETRY_DISABLED=1 CHECKPOINT_DISABLE=1
# Prisma's migration engine needs OpenSSL.
RUN apt-get update \
 && apt-get install --yes --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
RUN npm install --global pnpm@9.0.5
WORKDIR /app

FROM base AS build
# Dependencies come from the lockfile alone, so source edits keep this layer cached.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
RUN pnpm fetch
COPY . .
RUN pnpm install --offline --frozen-lockfile
ENV NEXT_OUTPUT=standalone API_URL=http://api:3001
RUN pnpm build
RUN pnpm --filter @docreview/api --prod deploy /deploy/api \
 && pnpm --filter @docreview/worker --prod deploy /deploy/worker \
 && pnpm --filter @docreview/scheduler --prod deploy /deploy/scheduler

# Runs before the apps start: applies migrations, then seeds version 1 of the fixtures.
# Both steps are safe to repeat. They are retried because the apps cannot start if
# this fails, and a busy machine can be slow to connect to a healthy database.
FROM build AS migrate
CMD ["sh", "-c", "for attempt in 1 2 3 4 5; do pnpm --filter @docreview/db run db:setup && exit 0; echo \"database setup failed (attempt $attempt of 5)\"; sleep 3; done; exit 1"]

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
USER node

FROM runtime AS api
COPY --from=build /deploy/api ./
CMD ["node", "dist/main.js"]

FROM runtime AS worker
COPY --from=build /deploy/worker ./
CMD ["node", "dist/main.js"]

FROM runtime AS scheduler
COPY --from=build /deploy/scheduler ./
CMD ["node", "dist/main.js"]

FROM runtime AS web
ENV HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
CMD ["node", "apps/web/server.js"]
