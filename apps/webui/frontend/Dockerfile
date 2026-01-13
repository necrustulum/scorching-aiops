# syntax=docker/dockerfile:1.7-labs

# =====================================
# Build arguments for flexibility
# =====================================
ARG NODE_VERSION=20
ARG PNPM_VERSION=9.15.0

# =====================================
# Stage 1: Base image with pnpm
# =====================================
FROM node:${NODE_VERSION}-alpine AS base

ARG PNPM_VERSION
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

# Install pnpm globally
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    corepack enable && \
    corepack prepare pnpm@${PNPM_VERSION} --activate

# Install system dependencies
RUN apk add --no-cache libc6-compat

WORKDIR /app

# =====================================
# Stage 2: Dependencies installation
# =====================================
FROM base AS deps

# Copy package files
COPY package.json pnpm-lock.yaml* .npmrc* ./

# Install dependencies with cache mount [web:391][web:394]
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    --mount=type=cache,id=pnpm-cache,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --prefer-offline

# =====================================
# Stage 3: Build application
# =====================================
FROM base AS builder

WORKDIR /app

# Copy dependencies from deps stage
COPY --from=deps /app/node_modules ./node_modules

# Copy source code
COPY . .

# Set build environment variables
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

# Build Next.js with standalone output [web:416]
RUN --mount=type=cache,id=next-cache,target=/app/.next/cache \
    pnpm build

# =====================================
# Stage 4: Production runner
# =====================================
FROM base AS runner

WORKDIR /app

# Set production environment
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME="0.0.0.0"
ENV PORT=3000

# Create non-root user for security [web:386]
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

# Copy public assets
COPY --from=builder /app/public ./public

# Copy standalone build output [web:416][web:419]
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

# Copy runtime environment injection script
COPY --chown=nextjs:nodejs docker-entrypoint.sh ./
RUN chmod +x docker-entrypoint.sh

# Switch to non-root user
USER nextjs

EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=40s --retries=3 \
    CMD node -e "require('http').get('http://localhost:3000/api/health', (r) => {process.exit(r.statusCode === 200 ? 0 : 1)})"

# Use entrypoint for runtime ENV injection
ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["node", "server.js"]
