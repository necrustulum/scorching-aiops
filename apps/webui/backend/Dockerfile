# syntax=docker/dockerfile:1.7-labs

# ============================================
# Stage 1: Base
# ============================================
FROM python:3.13-slim AS base

RUN apt-get update && \
    apt-get install -y --no-install-recommends \
    build-essential \
    python3-dev \
    libpq-dev \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# ============================================
# Stage 2: Dependencies
# ============================================
FROM base AS deps

COPY requirements.txt ./

# ИСПРАВЛЕНИЕ: убрали --no-cache-dir, которое противоречит --mount=type=cache.
# --mount=type=cache монтирует постоянный кэш pip в /root/.cache/pip,
# а --no-cache-dir запрещает pip его использовать — эти флаги взаимоисключают друг друга.
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install -r requirements.txt

# ============================================
# Stage 3: Production
# ============================================
FROM base AS runner

WORKDIR /app

# Create non-root user
RUN useradd -m -u 1000 fastapi && \
    chown -R fastapi:fastapi /app

# Copy dependencies from deps stage
COPY --from=deps /usr/local/lib/python3.13/site-packages /usr/local/lib/python3.13/site-packages
COPY --from=deps /usr/local/bin /usr/local/bin

# Copy application code
COPY --chown=fastapi:fastapi . .

USER fastapi

EXPOSE 8000

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/api/health', timeout=2)"

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
