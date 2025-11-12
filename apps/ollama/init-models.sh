#!/bin/bash
set -e

echo "📥 Initializing Ollama models..."

# Ждем готовности Ollama
until curl -s http://ollama:11434/api/tags > /dev/null; do
    echo "⏳ Waiting for Ollama..."
    sleep 5
done

# Список моделей для загрузки
MODELS=(
    "llama3.1:8b"
    "codellama:7b"
    "qwen2.5-coder:1.5b"
)

for model in "${MODELS[@]}"; do
    echo "📦 Pulling $model..."
    curl -X POST http://ollama:11434/api/pull -d "{\"name\": \"$model\"}" || echo "⚠️ Failed to pull $model"
done

echo "✅ Ollama models initialized"