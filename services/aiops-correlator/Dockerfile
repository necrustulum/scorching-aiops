# syntax=docker/dockerfile:1

# Стадия сборки
FROM golang:1.23-alpine AS builder

WORKDIR /app

# Копируем go.mod и go.sum для кеширования зависимостей
COPY go.mod go.sum ./
RUN go mod download

# Копируем весь исходный код
COPY . .

# Собираем статичный бинарник без CGO
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-w -s" -o aiops-correlator main.go

# Стадия рантайма
FROM alpine:latest

# CA-сертификаты для HTTPS-запросов
RUN apk --no-cache add ca-certificates tzdata

# Создаём non-root пользователя ДО копирования файлов
RUN addgroup -S appgroup && adduser -S appuser -G appgroup

# Рабочая директория, доступная для non-root
WORKDIR /app

# Копируем бинарник и конфиги с правильными правами
COPY --from=builder --chown=appuser:appgroup /app/aiops-correlator /app/aiops-correlator
# COPY --from=builder --chown=appuser:appgroup /app/rca_heuristics.yaml /app/heuristics.yaml

# Устанавливаем переменные окружения (до USER)
ENV HEURISTICS_PATH=/app/heuristics.yaml

# Переключаемся на non-root пользователя
USER appuser

EXPOSE 8080

# Healthcheck
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:8080/health || exit 1

CMD ["/app/aiops-correlator"]
