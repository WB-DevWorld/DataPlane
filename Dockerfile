# One file, two images:   docker build --target api .     docker build --target web .
FROM node:22-bookworm-slim AS base
WORKDIR /app
ENV CI=true NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY api/package.json api/
COPY web/package.json web/

FROM base AS api-build
RUN pnpm install --frozen-lockfile --filter data-platform-api
COPY api ./api
RUN pnpm --filter data-platform-api build && pnpm --filter data-platform-api deploy --prod --legacy /out && cp -r api/dist api/migrations /out/

FROM base AS web-build
RUN pnpm install --frozen-lockfile --filter data-platform-web
COPY web ./web
RUN pnpm --filter data-platform-web build

FROM node:22-bookworm-slim AS api
WORKDIR /app
ARG RELEASE=unknown
ENV NODE_ENV=production PORT=4100 RELEASE=$RELEASE
COPY --from=api-build /out ./
USER node
EXPOSE 4100
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s CMD ["node", "-e", "fetch('http://127.0.0.1:4100/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
# Brings the database up to date first. A copy that comes second waits for the first.
CMD ["sh", "-c", "node dist/base/migrate.js && exec node dist/main.js"]

FROM node:22-bookworm-slim AS web
WORKDIR /app/web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=web-build --chown=node:node /app/web/.next/standalone /app
COPY --from=web-build --chown=node:node /app/web/.next/static ./.next/static
COPY --from=web-build --chown=node:node /app/web/public ./public
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s CMD ["node", "-e", "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server.js"]
