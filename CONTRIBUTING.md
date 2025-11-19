# Contributing to Refact AIOps Platform

Thank you for your interest in contributing to Refact AIOps Platform!

This project is an experimental AIOps stack built on top of Refact Agent, eBPF, OpenTelemetry, Neo4j, and GitOps. We welcome contributions in the form of bug reports, feature suggestions, code improvements, documentation updates, and infrastructure enhancements.

## Quick Start for Contributors

**Prerequisites:**
- Linux or WSL2 environment
- Docker, kind, kubectl, helm
- Go 1.23.x, Python 3.11, Node.js LTS

**Setting up development environment:**

```
git clone <your-gitverse-or-gitflic-repo-url> refact-agent
cd refact-agent
chmod +x install.sh
./install.sh
```

This will deploy the full AIOps stack locally on kind, including Kafka (Strimzi), Neo4j, ClickHouse, Grafana, and all AIOps services.

**Making changes:**

1. Create a feature branch: `git checkout -b feature/your-feature-name`
2. Make your changes (code, tests, docs)
3. Test locally with `./install.sh` or service-specific tests
4. Commit with clear messages: `feat: add X` or `fix: resolve Y`
5. Push and create a Merge Request on Gitverse/Gitflic

**Where to contribute:**

- **Go services:** `services/aiops-correlator`, `services/remediation-controller`
- **Python services:** `services/ml-anomaly-detector`, `services/mcp-aiops-server`, `apps/webui/backend`
- **Frontend:** `apps/webui/frontend` (Next.js)
- **Infrastructure:** Kubernetes manifests, Argo CD configs, install script
- **Documentation:** README, guides, examples (EN/RU)

**Need help?** Open an issue on Gitverse/Gitflic with your question or proposal.

---

## Detailed Guidelines (Russian / Подробное руководство на русском)

Спасибо за интерес к развитию Refact AIOps Platform!

Проект задуман как учебная и исследовательская платформа для AIOps, поэтому любые улучшения — от багфиксов до экспериментов с ML и RCA — очень ценны.

---

### Область проекта

В этом репозитории живут:

- **Go‑сервисы:** `aiops-correlator` (корреляция eBPF/OTel → Neo4j RCA), `remediation-controller` (автоматическая ремедиация через Argo Rollouts и playbooks)
- **Python‑сервисы:** `ml-anomaly-detector` (FastAPI + Isolation Forest), `mcp-aiops-server` (MCP‑интеграция с Refact Agent), Web UI backend (FastAPI)
- **Next.js фронтенд:** Web UI для инцидентов, RCA‑графов и метрик
- **Kubernetes‑манифесты:** Argo CD, Argo Rollouts, HPAs, Strimzi Kafka, observability stack, namespaces
- **Сборочный скрипт:** `install.sh` для локального развертывания на kind

Вклады могут касаться любой части стека: кода, инфраструктуры, документации, примеров и CI/CD.

---

### Как можно помочь

**Типы вкладов:**

- 🐛 **Сообщать об ошибках** через issues в Gitverse/Gitflic
- 💡 **Предлагать улучшения:** новые фичи, оптимизации, идеи по архитектуре
- 🧠 **Улучшать RCA и ML:** новые правила корреляции, эвристики, пороговые схемы, causal‑графы в Neo4j
- 🛠️ **Добавлять remediation playbooks:** новые сценарии автоматического реагирования, интеграции с внешними системами (ITSM, ChatOps)
- 🎨 **Расширять Web UI:** новые экраны, метрики, улучшение UX/UI
- 📖 **Улучшать документацию:** README, примеры, диаграммы, переводы EN/RU
- ⚙️ **Совершенствовать инфраструктуру:** GitOps‑манифесты, CI/CD, оптимизация Kafka/Neo4j

**Перед крупными изменениями** лучше кратко обсудить идею в issue, чтобы подтвердить направление и избежать дублирования работы.

---

### Среда разработки

**Рекомендуемая конфигурация:**

- **ОС:** Linux или WSL2
- **Контейнеризация:** Docker Engine или Docker Desktop (доступ к Docker daemon из shell)
- **Kubernetes:** kind, kubectl, helm (устанавливаются автоматически через `install.sh`)
- **Языки:** Go 1.23.x, Python 3.11+, Node.js LTS
- **Редактор:** любой с поддержкой Go, Python, TypeScript (VS Code, GoLand, PyCharm)

**Локальное развертывание (kind):**

Для разработки удобно поднимать полный стек локально:

```
git clone <your-gitverse-or-gitflic-repo-url> refact-agent
cd refact-agent
chmod +x install.sh
./install.sh
```

Скрипт:
- создаст kind‑кластер `aiops-platform`
- установит metrics-server, Strimzi Kafka Operator, Kafka (KRaft mode), KafkaNodePool
- развернёт Neo4j, ClickHouse, Prometheus, Grafana
- соберёт и загрузит Docker‑образы всех сервисов
- применит Argo CD ApplicationSet для bootstrap платформы
- создаст HPA для всех компонентов

После завершения (10–15 минут):

```
# Проверить состояние
kubectl get pods -A
kubectl get hpa -A
kubectl -n kafka get kafka

# Port-forward для доступа к UI
kubectl port-forward -n argocd svc/argocd-server 8080:443
kubectl port-forward -n platform-webui svc/webui-frontend 3000:3000
kubectl port-forward -n platform-observability svc/grafana 3001:80
```

---

### Работа над сервисами

#### Go‑сервисы (correlator, remediation-controller)

**Расположение:**
- `services/aiops-correlator/` — корреляция eBPF/OTel, Kafka consumers, Neo4j RCA, ML‑интеграция
- `services/remediation-controller/` — автоматическая ремедиация, Argo Rollouts, GitLab Issues ITSM

**Локальная разработка:**

```
# Correlator
cd services/aiops-correlator
go mod download
go test ./...
go build -o aiops-correlator main.go

# Remediation Controller
cd ../remediation-controller
go mod download
go test ./...
go build -o remediation-controller main.go
```

**Сборка Docker‑образа:**

```
cd services/aiops-correlator
docker build -t ghcr.io/your-org/aiops-correlator:latest .
kind load docker-image ghcr.io/your-org/aiops-correlator:latest --name aiops-platform
kubectl rollout restart deployment -n platform-aiops-correlator aiops-correlator
```

**Best practices:**
- Покрывай новые функции юнит‑тестами
- Избегай ломающих изменений в HTTP‑эндпоинтах без обновления Web UI и MCP
- Используй structured logging (zerolog, logrus)
- Следуй Go code style: `gofmt`, `golangci-lint`

---

#### Python‑сервисы (ML, MCP, backend)

**Расположение:**
- `services/ml-anomaly-detector/` — FastAPI + scikit-learn Isolation Forest
- `services/mcp-aiops-server/` — MCP сервер для Refact Agent
- `apps/webui/backend/` — FastAPI backend для Web UI

**Локальная разработка:**

```
# ML Anomaly Detector
cd services/ml-anomaly-detector
python -m venv venv
source venv/bin/activate  # или venv\Scripts\activate на Windows
pip install -r requirements.txt
python main.py  # тестирование локально

# Сборка образа
docker build -t ghcr.io/your-org/ml-anomaly-detector:latest .
kind load docker-image ghcr.io/your-org/ml-anomaly-detector:latest --name aiops-platform
kubectl rollout restart deployment -n platform-ml ml-anomaly-detector
```

**Best practices:**
- Фиксируй зависимости в `requirements.txt` с точными версиями
- Используй виртуальные окружения (venv, poetry)
- Добавляй type hints (mypy)
- Форматирование: `black`, `isort`
- Тесты: `pytest`

---

#### Frontend (Next.js)

**Расположение:** `apps/webui/frontend/`

**Локальная разработка:**

```
cd apps/webui/frontend
npm ci
npm run dev  # запустит dev-сервер на http://localhost:3000
```

Backend API должен быть доступен на порту 8000 (или настроен через переменные окружения в `.env.local`).

**Сборка production‑образа:**

```
npm run build
docker build -t ghcr.io/your-org/aiops-webui:latest .
kind load docker-image ghcr.io/your-org/aiops-webui:latest --name aiops-platform
kubectl rollout restart deployment -n platform-webui webui-frontend
```

**Best practices:**
- Фавикон и бренд‑ресурсы в `public/favicon.ico` — следи за консистентностью
- Используй TypeScript для type safety
- Линтинг: `npm run lint`
- Тесты: `npm test` (если настроены Jest/React Testing Library)
- Следуй UI/UX паттернам из существующих компонентов

---

### Git‑процесс

**Основная ветка:** `main` (или `master`, в зависимости от настройки Gitverse/Gitflic)

**Workflow:**

1. **Форкни или создай feature‑ветку:**
   ```
   git checkout -b feature/kafka-integration
   # или
   git checkout -b fix/correlator-memory-leak
   ```

2. **Делай небольшие, осмысленные коммиты:**
   - ✅ `feat: add Kafka consumer for eBPF events`
   - ✅ `fix: resolve Neo4j connection timeout in correlator`
   - ✅ `docs: update README with Strimzi setup`
   - ❌ `update stuff` (слишком общее)
   - ❌ `wip` (незаконченная работа в коммите)

3. **Тестирование перед пушем:**
   ```
   # Go
   go test ./...
   
   # Python
   pytest
   
   # Frontend
   npm run lint
   npm test
   
   # Полная установка
   ./install.sh
   ```

4. **Пуш и создание MR/PR:**
   ```
   git push origin feature/kafka-integration
   ```
   Создай Merge Request на Gitverse/Gitflic с описанием:
   - Что изменилось
   - Зачем (issue, use case)
   - Как тестировать

5. **Code Review:** Дождись ревью, ответь на комментарии, внеси правки при необходимости

---

### Pull Requests / Merge Requests

**Структура хорошего MR:**

- **Заголовок:** краткое описание (например, `feat: add ML anomaly detector with Isolation Forest`)
- **Описание:**
  - Мотивация (зачем это нужно)
  - Список изменений
  - Влияние на установку / breaking changes
  - Ссылки на связанные issues
- **Тесты:** добавлены или обновлены (если применимо)
- **Документация:** обновлена (README, комментарии в коде)

**Чек‑лист перед созданием MR:**

- [ ] Код следует стилю проекта (Go fmt, Python black, TypeScript eslint)
- [ ] Добавлены/обновлены тесты
- [ ] Документация актуальна
- [ ] Локальная установка `./install.sh` проходит успешно
- [ ] Нет хардкоженных секретов и чувствительных данных
- [ ] Коммиты имеют осмысленные сообщения

---

### Стиль и лучшие практики

**Go:**
- Следуй [Effective Go](https://go.dev/doc/effective_go)
- Форматирование: `gofmt`, `goimports`
- Линтинг: `golangci-lint run`
- Обработка ошибок: всегда проверяй `err != nil`

**Python:**
- PEP 8, type hints
- Форматирование: `black`, `isort`
- Линтинг: `flake8`, `mypy`
- Docstrings: используй Google/NumPy style

**TypeScript/JavaScript:**
- ES6+, async/await
- Форматирование: Prettier
- Линтинг: ESLint
- Типизация: строгая проверка TypeScript

**Kubernetes manifests:**
- YAML lint: `yamllint`
- Используй `kubectl apply --dry-run=client` для валидации
- Секреты — через Secret ресурсы, не хардкодь в манифестах

**Документация:**
- README должен быть актуальным
- Комментарии в коде — только там, где логика неочевидна
- Примеры и диаграммы приветствуются

---

### Тестирование

**Unit tests:**

```
# Go
cd services/aiops-correlator
go test -v ./...

# Python
cd services/ml-anomaly-detector
pytest -v

# Frontend (если настроены)
cd apps/webui/frontend
npm test
```

**Integration tests:**

Полная установка на kind:

```
./install.sh

# Проверка здоровья компонентов
kubectl get pods -A
kubectl get hpa -A
kubectl -n kafka get kafka
kubectl logs -n platform-aiops-correlator -l app=aiops-correlator --tail=50
```

**Manual testing checklist:**

- [ ] Kafka‑кластер Ready, топики созданы
- [ ] Correlator читает из Kafka, пишет в Neo4j
- [ ] ML‑детектор возвращает аномалии через `/predict`
- [ ] Web UI показывает инциденты и метрики
- [ ] HPA корректно масштабирует реплики при нагрузке
- [ ] Remediation controller выполняет playbooks

---

### Обратная совместимость

Старайся делать изменения обратносовместимыми:

- **HTTP API:** добавление новых полей — ок, удаление/переименование — breaking change
- **Kafka message format:** новые поля в JSON — ок, изменение структуры — breaking change
- **Kubernetes manifests:** новые ресурсы — ок, удаление required полей — breaking change

Если breaking change неизбежен:
1. Обсуди в issue
2. Обнови документацию с migration guide
3. Обнови CHANGELOG (если есть)
4. Обнови версию сервиса/образа

---

### Code of Conduct

Базовые принципы:
- Уважение к другим участникам
- Конструктивная критика
- Отсутствие токсичности, харассмента, дискриминации

Мы следуем духу открытого сотрудничества. Если нужен формальный Code of Conduct, можем добавить [Contributor Covenant](https://www.contributor-covenant.org/).

---

### Вопросы и помощь

**Где задавать вопросы:**

- **Issues на Gitverse/Gitflic:** для багов, feature requests, обсуждений
- **Draft MR/PR:** для экспериментальных изменений, требующих обсуждения
- **README:** проверь документацию и примеры сначала

**Полезные ресурсы:**

- [README.md](./README.md) — обзор проекта, quick start
- [README-platform.md](./README-platform.md) — краткий обзор платформы на русском
- [Официальная документация Strimzi](https://strimzi.io/docs/)
- [Argo CD Documentation](https://argo-cd.readthedocs.io/)
- [Neo4j Graph Database](https://neo4j.com/docs/)

---

## Примеры вкладов

### Пример 1: Добавление нового ML‑алгоритма

1. Форк и feature‑ветка: `feature/add-lstm-anomaly-detector`
2. Код: `services/ml-anomaly-detector/models/lstm.py`
3. Тесты: `services/ml-anomaly-detector/tests/test_lstm.py`
4. Endpoint: обновить `main.py` с новым route `/predict/lstm`
5. Документация: обновить README с описанием LSTM‑модели
6. MR с описанием: зачем LSTM, какие метрики улучшились, как тестировать

### Пример 2: Улучшение Web UI

1. Feature‑ветка: `feature/add-rca-graph-zoom`
2. Код: `apps/webui/frontend/components/RCAGraph.tsx`
3. Зависимости: `npm install react-zoom-pan-pinch`
4. Тесты: обновить snapshot tests
5. Screenshot: добавить в MR пример нового UI
6. Документация: обновить README‑platform с новой фичей

### Пример 3: Оптимизация Kafka

1. Feature‑ветка: `fix/kafka-consumer-lag`
2. Изменения:
   - `services/aiops-correlator/main.go`: batch processing
   - `platform-aiops-correlator/hpa.yaml`: обновить metrics
3. Тесты: load testing скрипт для Kafka throughput
4. Документация: добавить раздел "Performance Tuning" в README
5. MR: показать до/после метрики (messages/sec, lag)

---

## Благодарности

Спасибо всем контрибьюторам, которые помогают развивать Refact AIOps Platform!

Каждый вклад — от исправления опечатки до реализации нового ML‑алгоритма — делает проект лучше и помогает сообществу осваивать AIOps на практике.

**Добро пожаловать в команду! 🚀**

---

**Made with ❤️ by the Refact community**