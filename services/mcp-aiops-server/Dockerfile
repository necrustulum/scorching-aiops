# syntax=docker/dockerfile:1

# Лёгкий базовый образ, как рекомендует Docker (minimize surface area)
FROM python:3.11-slim

# Рабочая директория внутри контейнера
WORKDIR /app

# Базовые настройки Python (best practices)
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

# Минимальный набор системных пакетов:
# - git и curl нужны MCP-инструментам (работа с репо, HTTP)
# - ca-certificates для HTTPS
RUN apt-get update && apt-get install -y --no-install-recommends \
    git curl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Копируем весь код MCP-сервера
# Так мы не привязаны к наличию/отсутствию конкретных файлов
COPY . .

# Устанавливаем Python-зависимости, если есть requirements.txt
# (Docker не умеет условный COPY, поэтому условие переносим в RUN)
RUN if [ -f requirements.txt ]; then \
      pip install --no-cache-dir -r requirements.txt; \
    fi

# Переменные окружения для связки с платформой:
# - URL Refact-агента в кластере (как в devinfra-agent)
# - флаг, что мы внутри кластера K8s
# ВАЖНО: API-ключ НЕ задаём в Dockerfile, а передаём через секреты Kubernetes,
# что соответствует официальным рекомендациям Docker по секретам.
ENV REFACT_API_URL="http://refact-agent.platform-agent-server.svc:8001/v1/chat/completions" \
    K8S_IN_CLUSTER="true"

# MCP-сервер слушает 8000 (если у тебя другой порт — поправь и здесь, и в коде/манифестах)
EXPOSE 8000

# Точка входа: запускаем твой сервер
# Если у тебя FastAPI/uvicorn, то, например:
# CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
CMD ["python", "main.py"]
