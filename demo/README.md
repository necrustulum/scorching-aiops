# 🔥 Scorching AIOps — E2E Demo

Автономная демонстрация платформы AIOps для ВКР: eBPF-телеметрия → каузальный
граф → LLM-анализ → автономная ремедиация в реальном Kubernetes-кластере (k3d).

## Требования

- Linux с поддержкой Docker и systemd (проверено на ALT Atomic Workstation)
- NVIDIA GPU + nvidia-container-toolkit (для Ollama с GPU; минимум 4 ГБ VRAM)
- k3d + kubectl (реальный однонодовый Kubernetes-кластер)
- ~8 ГБ RAM свободно, ~15 ГБ диска

## Установка на ALT Atomic

ALT Atomic использует `apm` вместо обычного `apt`/`dnf`. Полный набор системных
пакетов для стенда:

```bash
sudo apm system install helm docker-engine docker-compose \
    kubernetes1.35-client nvidia-container-toolkit ollama-cuda
```

После установки пакетов — поднимаем k3d-кластер и инфраструктурные namespace:

```bash
./SETUP_BEFORE_DEMO.sh
```

### Запуск Ollama с GPU

`ollama-cuda` из `apm` не всегда поднимается автоматически с нужными переменными
окружения. Перед первым запуском стоит проверить, не висит ли уже какой-то
процесс на порту 11434, и перезапустить чисто:

```bash
# Проверяем что занимает порт Ollama
ss -tlpn | grep 11434

# Если что-то висит — останавливаем (или kill -9 <pid> из вывода выше)
systemctl --user stop ollama 2>/dev/null || true

# Запускаем заново с нужными переменными:
# OLLAMA_HOST=0.0.0.0 — иначе Docker-контейнеры не достучатся до хоста
# OLLAMA_KEEP_ALIVE=60m — модель не выгружается из VRAM между фазами демо
OLLAMA_HOST="0.0.0.0:11434" OLLAMA_KEEP_ALIVE="60m" ollama serve &

# Подтягиваем модель (один раз)
ollama pull gemma4:e2b
```

## Структура

```
demo/
├── demo-e2e.sh                ← Главный скрипт (10 фаз, запускай его)
├── SETUP_BEFORE_DEMO.sh       ← k3d-кластер + namespace (запускать один раз)
├── docker-compose.demo.yml    ← ClickHouse + Neo4j + Kafka
├── microservices.py           ← 5 микросервисов (Tetragon-эмулятор,
│                                 коррелятор, оркестратор, контроллер
│                                 ремедиации, подавление шума)
├── main_demo.py                ← Backend (FastAPI, ReAct-агент, OAPAV API)
├── Dockerfile.backend          ← Сборка backend-контейнера (+ kubectl)
├── Dockerfile.svc              ← Сборка образа для микросервисов (+ kubectl)
├── helpers.py                  ← Утилиты форматирования вывода в терминал
├── requirements-demo.txt       ← Python-зависимости
├── test-scenario.yaml          ← Тестовый K8s Job (production-кластер, не demo)
└── README.md                   ← Этот файл
```

## Запуск

```bash
cd demo
chmod +x demo-e2e.sh SETUP_BEFORE_DEMO.sh
./SETUP_BEFORE_DEMO.sh   # один раз: поднимает k3d-кластер
./demo-e2e.sh            # сам прогон, повторяемый
```

Скрипт проходит **10 фаз** с паузами для скриншотов (Enter — следующая фаза):

| Фаза | Компонент | Что демонстрируется |
|------|-----------|----------------------|
| 1/10 | ClickHouse + Neo4j + Kafka | Поднимается инфраструктура хранения и шины событий |
| 2/10 | Tetragon eBPF (эмулятор) | Генерация событий ядра (OOM_KILL, сетевые ошибки) → Kafka |
| 3/10 | Correlator | Kafka → каузальный граф Neo4j, выбор root cause по семантике аномалии |
| 4/10 | gemma4:e2b | Прямой тест LLM: RCA-анализ инцидента на GPU |
| 5/10 | Orchestrator (OAPAV) | Observe → Analyze → Plan → Apply → Verify, полный агентный цикл |
| 6/10 | Remediation Controller | Kafka → реальный `kubectl` (restart/patch/scale/rollback) → ClickHouse audit |
| 7/10 | Alert Suppression | Адаптивное подавление шума через граф зависимостей (S1+S2+S3 confidence) |
| 8/10 | Backend API | FastAPI: инциденты, blast radius, AI Explain, self-healing stats |
| 9/10 | WebUI Operator | ReAct-агент в чате; оператор сам ставит задачу, агент сам пишет код и K8s-манифесты |
| 10/10 | Argo CD (mock) | GitOps-статус приложений (ВКР раздел 3.4.2) |

## Доступ к сервисам (после запуска)

| Сервис | URL | Логин |
|--------|-----|-------|
| ClickHouse | http://localhost:8123/play | — |
| Neo4j Browser | http://localhost:7474 | neo4j / neo4j-aiops-password |
| Backend API (Swagger) | http://localhost:8000/docs | — |
| Ollama | http://localhost:11434 | — |
| nginx-demo (через k3d) | http://localhost:30080 | — |

## Архитектурная заметка: WebUI-агент не использует готовые рецепты

В фазе 9 ReAct-агент **не** вызывает специализированные «деплой одной кнопкой»
инструменты для сложных задач (например, развернуть Flask + nginx + PostgreSQL
с логином). Вместо этого у него есть только примитивы — `bash_exec`,
`kubectl_exec`, `write_to_pod`, `generate_k8s_manifest` — и он сам пишет код
Flask-приложения, сам формирует nginx-конфиг, сам тестирует и сам исправляет
ошибки, если тест упал. Это тот же принцип, на котором работает Claude Code:
никакого зашитого workflow под конкретную задачу, только базовые инструменты
и самостоятельная композиция решения.

## Полезные команды во время демо

```bash
# Статус подов в demo-namespace
kubectl get all -n demo

# Логи конкретного микросервиса (контейнер живёт только во время своей фазы)
docker logs aiops-orchestrator
docker logs aiops-correlator

# Заглянуть в граф зависимостей и инцидентов
# (после открытия Neo4j Browser выше)
MATCH (i:Incident)-[:AFFECTS]->(s:Service) RETURN i, s

# Проверить что LLM реально получила memory-контекст при OOM
docker logs aiops-orchestrator 2>&1 | grep "Neo4j context"
```

## Остановка

```bash
docker compose -f docker-compose.demo.yml -p aiops-demo down -v
k3d cluster delete aiops   # если нужно полностью снести кластер
```
