# oven/bun:1.4.5-alpine, manifest list covering linux/amd64 + linux/arm64.
# Bump: docker buildx imagetools inspect oven/bun:<tag> -> the top-level Digest.
# Build stage
FROM --platform=$BUILDPLATFORM oven/bun:1.4.5-alpine@sha256:da816670775f4c2b4e990b6b1847cf5540dcdc721a42033dd331ce7a88ba6a3b AS builder

RUN apk add --no-cache python3 make g++

WORKDIR /app

# Copy only package files first for better caching
COPY package.json bun.lock ./
COPY packages/typescript-config/package.json ./packages/typescript-config/
COPY packages/email/package.json ./packages/email/
COPY packages/libs/package.json ./packages/libs/
COPY packages/permissions/package.json ./packages/permissions/
COPY packages/search/package.json ./packages/search/
COPY packages/mcp/package.json ./packages/mcp/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
COPY apps/site/package.json ./apps/site/

# Install dependencies
RUN HUSKY=0 bun install --frozen-lockfile --filter @kaneo/api --filter .

# Copy source files
COPY packages/typescript-config ./packages/typescript-config
COPY packages/email ./packages/email
COPY packages/libs ./packages/libs
COPY packages/permissions ./packages/permissions
COPY packages/search ./packages/search
COPY i18n ./i18n
COPY apps/api ./apps/api

# Build email package first
WORKDIR /app/packages/email
RUN bun run build

# Build permissions package
WORKDIR /app/packages/permissions
RUN bun run build

# Build search package
WORKDIR /app/packages/search
RUN bun run build

# Fix TypeScript config and build API
WORKDIR /app/apps/api
RUN sed -i 's/"extends": "@kaneo\/typescript-config\/base.json"/"extends": "..\/..\/packages\/typescript-config\/base.json"/g' /app/apps/api/tsconfig.json && \
  bun run build

# Production dependencies stage - runs on the BUILD platform (native, no QEMU emulation).
# All API runtime deps are pure JavaScript (bcrypt was replaced with bcryptjs), so the
# resulting node_modules is architecture-independent and safe to copy into the arm64 runtime.
FROM --platform=$BUILDPLATFORM oven/bun:1.4.5-alpine@sha256:da816670775f4c2b4e990b6b1847cf5540dcdc721a42033dd331ce7a88ba6a3b AS prod-deps

WORKDIR /app

COPY package.json bun.lock ./
COPY packages/typescript-config/package.json ./packages/typescript-config/
COPY packages/libs/package.json ./packages/libs/
COPY packages/email/package.json ./packages/email/
COPY packages/permissions/package.json ./packages/permissions/
COPY packages/search/package.json ./packages/search/
COPY packages/mcp/package.json ./packages/mcp/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
COPY apps/site/package.json ./apps/site/

RUN sed -i 's/"prepare": "husky"/"prepare": ""/g' package.json && \
  HUSKY=0 NODE_ENV=production bun install --production --omit=peer --frozen-lockfile --filter @kaneo/api --filter .

# Built application and workspace packages
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/apps/api/drizzle ./apps/api/drizzle
# dist only: the builder's node_modules symlinks point at store paths that differ
# from this --production install, so copying them breaks resolution.
COPY --from=builder /app/packages/email/dist ./packages/email/dist
COPY --from=builder /app/packages/permissions/dist ./packages/permissions/dist
COPY --from=builder /app/packages/search/dist ./packages/search/dist

# Bun aborts under QEMU emulation ("qemu: uncaught target signal 6"), so nothing that runs
# bun may sit in a target-platform stage: this check runs on the build platform instead.
# The tree is pure JavaScript, hence identical for every target architecture.
RUN cd /app/apps/api && bun -e "const fs=require('fs');for(const m of ['bcryptjs','hono','pg','drizzle-orm','better-auth','ioredis','valibot','octokit','@modelcontextprotocol/sdk','@sentry/bun']){fs.accessSync('node_modules/'+m+'/package.json')}" && \
  bun -e "await import('@kaneo/permissions'); await import('@kaneo/email'); await import('@kaneo/search'); console.log('workspace packages resolve')"

# Production stage
FROM oven/bun:1.4.5-alpine@sha256:da816670775f4c2b4e990b6b1847cf5540dcdc721a42033dd331ce7a88ba6a3b AS runtime

# Set up user in a single layer
RUN addgroup -g 1001 appuser && \
  adduser -u 1001 -G appuser -D appuser && \
  mkdir -p /app/apps/api/data && \
  chown -R appuser:appuser /app

WORKDIR /app
ENV NODE_ENV=production

# Production node_modules built natively on the build platform (pure JS, arch-independent)
COPY --from=prod-deps --chown=appuser:appuser /app ./

# Switch to non-root user
USER appuser
WORKDIR /app/apps/api
EXPOSE 1337

# Add health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://127.0.0.1:1337/api/health || exit 1

CMD ["bun", "dist/index.js"]
