FROM node:20-alpine

ENV NODE_ENV=production
ARG PNPM_BUILD="pnpm install --prod --frozen-lockfile"
EXPOSE 8080/tcp

LABEL maintainer="Mercury Workshop"
LABEL summary="Scramjet Demo Image"
LABEL description="Example application of Scramjet"

WORKDIR /app

COPY ["package.json", "pnpm-lock.yaml", "./"]
RUN apk add --upgrade --no-cache python3 make g++
RUN corepack enable && $PNPM_BUILD

COPY . .

# Write .br/.gz copies of the proxy's static files once, at build time, so the
# server can send them compressed without spending CPU on every request.
RUN node scripts/precompress.mjs

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-8080}/healthz" >/dev/null || exit 1

ENTRYPOINT [ "node" ]
CMD ["src/index.js"]
