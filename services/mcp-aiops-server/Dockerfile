FROM python:3.11-slim

# Рабочая директория внутри контейнера
WORKDIR /app

# Базовые настройки Python
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

# Системные зависимости: git, curl, ca-certificates
# (чтобы MCP‑tools могли работать с git/HTTP и не падать на SSL)
RUN apt-get update && apt-get install -y --no-install-recommends \
    git curl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Устанавливаем Python-зависимости
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Копируем исходники MCP AIOps сервера
COPY . .

# Переменные окружения для связки с платформой
# REFACT_API_URL — URL Refact-агента в кластере (как в devinfra-agent и mcp-интеграции)
# REFACT_API_KEY — API-ключ (берётся из секрета refact-agent-secrets)
# K8S_IN_CLUSTER — подсказка коду, что он работает внутри кластера
ENV REFACT_API_URL="http://refact-agent.platform-agent-server.svc:8001/v1/chat/completions" \
    REFACT_API_KEY="" \
    K8S_IN_CLUSTER="true"

# MCP-сервер по умолчанию слушает на 8000 (если у тебя другой порт — поменяй)
EXPOSE 8000

# Точка входа: запускаем твой сервер
# Если у тебя модуль называется не main.py — поправь команду ниже
CMD ["python", "main.py"]
