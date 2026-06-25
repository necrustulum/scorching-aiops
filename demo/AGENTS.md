# Scorching AIOps — AGENTS.md
# Memory file (Deep Agents pattern: всегда загружается в system prompt)
# Ключевые факты о проекте которые агент должен знать по умолчанию

## Стек
- Kubernetes: k3d кластер "aiops", namespace "demo"
- LLM: gemma4:e2b через Ollama (или SGLang/vLLM/GigaChat через LLM_BACKEND)
- БД: ClickHouse (инциденты, метрики) + Neo4j (граф зависимостей)
- События: Tetragon eBPF → Kafka → correlator → Neo4j
- Backend: FastAPI на порту 8000

## Правила работы
- ВСЕГДА начинать с get_cluster_status чтобы видеть что существует
- После apply_manifest → tnr_check → при REGRESSION → tnr_undo
- Файлы > 3 строк писать через write_file_b64 (не echo в bash_exec)
- task() имеет таймаут 10 минут (2 Reflexion trials по 5 мин)
- compact_conversation вызывать между большими блоками работы

## Ключевые метрики системы
- Автономное разрешение: 69% инцидентов без участия человека
- MTTR: 287.5 секунд (vs 45 минут вручную, ускорение 9.4×)
- Полный цикл OAPAV: < 30 секунд
