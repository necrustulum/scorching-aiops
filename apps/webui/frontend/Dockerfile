# apps/webui/frontend/Dockerfile

# ==================================================
# СОВРЕМЕННЫЙ СИНТАКСИС (2026) [web:657]
# ==================================================
# syntax=docker/dockerfile:1.7

# ==================================================
# Args
# ==================================================
ARG NODE_VERSION=20
ARG PNPM_VERSION=9.15.0

# ==================================================
# Base: Node + pnpm [web:655]
# ==================================================
FROM node:${NODE_VERSION}-alpine AS base

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

RUN apk add --no-cache libc6-compat && \
    corepack enable && \
    corepack prepare pnpm@${PNPM_VERSION} --activate

WORKDIR /app

# ==================================================
# Dependencies [web:634]
# ==================================================
FROM base AS deps

# Copy package files
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml* .npmrc* ./

# ✅ КРИТИЧНО: Используем --no-frozen-lockfile в dev [web:653]
# Для production: используем обновленный lockfile
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --no-frozen-lockfile --prefer-offline

# ==================================================
# Builder [web:637]
# ==================================================
FROM base AS builder

WORKDIR /app

# Copy dependencies
COPY --from=deps /app/node_modules ./node_modules

# Copy source
COPY .eslintrc.json .npmrc .prettierrc.json next-env.d.ts next.config.mjs package.json pnpm-lock.yaml pnpm-workspace.yaml* postcss.config.mjs tailwind.config.js tsconfig.json . .

# Build with standalone output
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
# Server-side (Next.js route handlers) — resolve via K8s DNS
ENV BACKEND_URL=http://webui-backend.platform-webui.svc.cluster.local:8000
ENV BACKEND_API_URL=http://webui-backend.platform-webui.svc.cluster.local:8000
ENV BACKEND_BASE_URL=http://webui-backend.platform-webui.svc.cluster.local:8000
# Client-side (browser) — empty = use relative URLs = goes through Ingress
ENV NEXT_PUBLIC_BACKEND_URL=
ENV NEXT_PUBLIC_API_URL=

RUN --mount=type=cache,id=next,target=/app/.next/cache \
    pnpm build

# ==================================================
# Runner (Production)
# ==================================================
FROM base AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME="0.0.0.0"
ENV PORT=3000
# Use 3000 for server, but expose 3003 for frontend
EXPOSE 3003

# Create user [web:655]
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

# Copy built application [web:637]
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/postcss.config.mjs ./
COPY --from=builder --chown=nextjs:nodejs /app/tailwind.config.js ./

# Copy entrypoint if exists
COPY --chown=nextjs:nodejs docker-entrypoint.sh* ./
RUN test -f docker-entrypoint.sh && chmod +x docker-entrypoint.sh || true

USER nextjs

EXPOSE 3003

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=40s --retries=3 \
    CMD node -e "require('http').get('http://localhost:3000/api/health', (r) => {process.exit(r.statusCode === 200 ? 0 : 1)})" || exit 1

# Start
CMD ["node", "server.js"]


