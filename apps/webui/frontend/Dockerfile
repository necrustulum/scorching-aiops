# apps/webui/frontend/Dockerfile

# ========================================
# Этап 1: Установка зависимостей
# ========================================
FROM node:20-alpine AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci

# ========================================
# Этап 2: Сборка приложения
# ========================================
FROM node:20-alpine AS builder
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Переменные окружения для билда (если нужны)
ENV NEXT_TELEMETRY_DISABLED=1

RUN npm run build

# ========================================
# Этап 3: Production образ
# ========================================
FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

# Копируем public и .next из builder
COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs

EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
ENV BACKEND_API_URL=http://aiops-webui-backend.platform-webui.svc:8000

CMD ["node", "server.js"]
