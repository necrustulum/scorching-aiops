# 🔥 Scorching AIOps — E2E Demo

Автономная демонстрация платформы AIOps для ВКР.  
Запускается через Docker Compose — **без Kind, без Kubernetes**.

## Требования

- Docker + Docker Compose v2
- NVIDIA GPU + nvidia-container-toolkit (для Ollama с GPU)
- ~8 GB RAM свободно, ~15 GB диска

## Структура

```
demo/
├── demo-e2e.sh               ← Главный скрипт (запускай его)
├── docker-compose.demo.yml   ← Все сервисы
├── main_demo.py              ← Backend (FastAPI, реальные БД + LLM)
├── Dockerfile.backend        ← Сборка backend-контейнера
├── requirements-demo.txt     ← Python зависимости
├── otel-config.yaml          ← Конфиг OpenTelemetry Collector
└── README.md                 ← Этот файл
```

## Запуск

```bash
cd demo
chmod +x demo-e2e.sh
./demo-e2e.sh
```

Скрипт запускает сервисы **пофазно** с паузами для скриншотов:

| Фаза | Сервисы | Что демонстрируется |
|------|---------|---------------------|
| 1/6  | ClickHouse + Neo4j | OLAP-хранилище инцидентов + граф зависимостей |
| 2/6  | Kafka (KRaft) | Event-driven pipeline ремедиации |
| 3/6  | Ollama (GPU) | LLM анализ инцидентов на RTX |
| 4/6  | OTel Collector | Сбор метрик и трейсов (OTLP) |
| 5/6  | FastAPI Backend | API: инциденты, метрики, AI Chat, self-healing |
| 6/6  | Full Stack Test | Полная цепочка запросов через все сервисы |

## Доступ к сервисам (после запуска)

| Сервис | URL | Логин |
|--------|-----|-------|
| ClickHouse | http://localhost:8123/play | — |
| Neo4j Browser | http://localhost:7474 | neo4j / neo4j-aiops-password |
| Backend API (Swagger) | http://localhost:8000/docs | — |
| Ollama | http://localhost:11434 | — |
| OTel Prometheus | http://localhost:8889/metrics | — |

## Остановка

```bash
docker compose -f docker-compose.demo.yml -p aiops-demo down -v
```
