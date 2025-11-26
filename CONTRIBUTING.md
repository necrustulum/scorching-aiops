# Contributing to Refact AIOps Platform

Thank you for your interest in contributing to Refact AIOps Platform.

This project is a research‑grade AIOps stack built on top of Refact Agent, eBPF, OpenTelemetry, Neo4j, ClickHouse and GitOps. We welcome contributions in the form of bug reports, feature suggestions, code improvements, documentation updates, and infrastructure enhancements. 

---

## Quick Start for Contributors

**Prerequisites**

- Linux or WSL2 environment  
- Docker, kind, kubectl, helm  
- Go 1.23.x, Python 3.11, Node.js LTS

**Setting up development environment**

```
git clone <your-gitverse-or-gitflic-repo-url> refact-agent
cd refact-agent
chmod +x install.sh
./install.sh
```

This will deploy the full AIOps stack locally on kind, including Kafka (Strimzi), Neo4j, ClickHouse, Grafana, Refact Agent and all AIOps services. 

**Making changes**

1. Create a feature branch:  
   `git checkout -b feature/your-feature-name`  
2. Make your changes (code, tests, docs).  
3. Test locally with `./install.sh` or service‑specific tests.  
4. Commit with clear messages, for example: `feat: add X` or `fix: resolve Y`.  
5. Push and create a Merge Request / Pull Request on Gitverse/Gitflic (or GitHub mirror).

**Where to contribute**

- Go services:  
  - `services/aiops-correlator`  
  - `services/remediation-controller`  
- Python services:  
  - `services/aiops-orchestrator`  
  - `services/alert-suppression-service`  
  - `services/model-maintenance-service`  
  - `services/ebpf-metrics-bridge` (if present in your tree)  
  - `services/ml-anomaly-detector` (optional ML detectors)  
  - `apps/webui/backend`  
  - `mcp/server`  
- Frontend: `apps/webui/frontend` (Next.js)  
- Infrastructure: Kubernetes manifests under `apps/`, `platform/`, `k8s/`, install scripts under `hack/` and root `install.sh` / `install.ps1`.  
- Documentation: `README.md`, `README-platform.md`, `docs/` site, examples (EN/RU). 

If you are unsure where a change should go, open an issue and describe your idea.

---

## Project Scope (Russian / Область проекта)

В этом репозитории живут:

- Go‑сервисы: `aiops-correlator` (корреляция eBPF/OTel → Neo4j RCA), `remediation-controller` (авто‑ремедиация через Kubernetes и Argo Rollouts).  
- Python‑сервисы: `aiops-orchestrator` (LangGraph агент для инцидентов), `alert-suppression-service`, `model-maintenance-service`, возможно `ml-anomaly-detector` и различные мосты/шлюзы.  
- Web UI: Next.js фронтенд и FastAPI backend для инцидентов, RCA, метрик и DevInfra‑действий.  
- Kubernetes‑манифесты: Argo CD, Argo Rollouts, HPAs, Strimzi Kafka, ClickHouse, Neo4j, observability stack, eBPF/Tetragon.  
- Инфраструктура GitOps: ApplicationSet, RBAC, сетевые политики, платформенные секреты и конфигурации. 

Любые улучшения кода, инфраструктуры, документации и примеров приветствуются.

---

## How You Can Help

Types of contributions:

- Report bugs via issues (describe environment, steps, expected vs actual behavior).  
- Propose improvements: new AIOps features, optimizations, architectural changes.  
- Improve RCA/ML logic: new correlation rules, heuristics, thresholding schemes, causal graph patterns in Neo4j.  
- Add remediation playbooks: new SOP flows, ITSM / ChatOps integrations (GitLab Issues, Slack, etc.).  
- Extend Web UI: new views, metrics, UX improvements, incident evaluation dashboards.  
- Improve documentation: README, walkthroughs, diagrams, translations EN/RU.  
- Enhance infrastructure: Helm/Argo manifests, CI/CD workflows, performance tuning for Kafka, ClickHouse, Neo4j. 

Before starting a large change, open an issue to agree on direction and avoid duplicated work.

---

## Development Environment

**Recommended setup**

- OS: Linux or WSL2  
- Containers: Docker Engine or Docker Desktop with CLI access  
- Kubernetes: kind, kubectl, helm (installed automatically via `install.sh` if missing)  
- Languages: Go 1.23.x, Python 3.11+, Node.js LTS  
- Editor: any with Go/Python/TS support (VS Code, GoLand, PyCharm, etc.)

**Local deployment on kind**

For realistic development, run the full stack locally:

```
git clone <your-gitverse-or-gitflic-repo-url> refact-agent
cd refact-agent
chmod +x install.sh
./install.sh
```

The script will:

- create a kind cluster `aiops-platform`;  
- install metrics‑server, Strimzi Kafka Operator and Kafka (KRaft mode);  
- deploy Neo4j, ClickHouse, Prometheus, Grafana;  
- build and load Docker images for all services;  
- apply Argo CD ApplicationSet and bootstrap the platform;  
- create HPAs and apply RBAC / NetworkPolicies. 

After 10–15 minutes:

```
kubectl get pods -A
kubectl get hpa -A
kubectl -n kafka get kafka
```

Use `kubectl port-forward` to access Argo CD, Web UI and Grafana (see README).

---

## Working on Services

### Go services (correlator, remediation-controller)

Location:

- `services/aiops-correlator`  
- `services/remediation-controller`

Basic workflow:

```
cd services/aiops-correlator
go mod download
go test ./...
go build -o aiops-correlator main.go

cd ../remediation-controller
go mod download
go test ./...
go build -o remediation-controller main.go
```

Build and load Docker image:

```
cd services/aiops-correlator
docker build -t ghcr.io/your-org/aiops-correlator:latest .
kind load docker-image ghcr.io/your-org/aiops-correlator:latest --name aiops-platform
kubectl rollout restart deployment -n platform-aiops-correlator aiops-correlator
```

Best practices:

- Add unit tests for new logic.  
- Avoid breaking HTTP/JSON contracts without updating Web UI and MCP tools.  
- Use structured logging and clear error messages.  
- Run `gofmt` and static analysis before committing.

### Python services (orchestrator, suppression, maintenance, backend, MCP)

Location:

- `services/aiops-orchestrator`  
- `services/alert-suppression-service`  
- `services/model-maintenance-service`  
- `services/ml-anomaly-detector` (if used)  
- `apps/webui/backend`  
- `mcp/server`  

Example workflow:

```
cd services/aiops-orchestrator
python -m venv venv
source venv/bin/activate
pip install -r requirements.txt
pytest  # if tests are present
python main.py  # or uvicorn server:app --reload for local runs
```

Build image and roll out:

```
docker build -t ghcr.io/your-org/aiops-orchestrator:latest .
kind load docker-image ghcr.io/your-org/aiops-orchestrator:latest --name aiops-platform
kubectl rollout restart deployment -n platform-aiops-orchestrator aiops-orchestrator
```

Best practices:

- Pin versions in `requirements.txt`.  
- Use type hints and `mypy` where possible.  
- Format code with `black` and `isort`.  
- Add tests with `pytest` for non‑trivial logic.

### Frontend (Next.js)

Location: `apps/webui/frontend`

Development:

```
cd apps/webui/frontend
npm ci
npm run dev  # dev server on http://localhost:3000
```

Ensure backend API is reachable (e.g. `http://localhost:8000` via port‑forward or `.env.local` configuration).

Build image:

```
npm run build
docker build -t ghcr.io/your-org/aiops-webui:latest .
kind load docker-image ghcr.io/your-org/aiops-webui:latest --name aiops-platform
kubectl rollout restart deployment -n platform-webui webui-frontend
```

Best practices:

- Use TypeScript and strict typing.  
- Run `npm run lint` before committing.  
- Keep UI consistent with existing glass‑style components.  
- Avoid hard‑coding backend URLs; use environment variables.

---

## Git Workflow

- Main branch: `main` (or `master`, depending on hosting).  
- Use feature branches for changes: `feature/...` or `fix/...`.

Typical flow:

1. Create a feature branch  
   `git checkout -b feature/add-alert-suppression`  
2. Implement changes + tests + docs.  
3. Run tests (Go, Python, frontend) and, if relevant, a local `./install.sh`.  
4. Push and open MR/PR with a clear description.  

Good commit messages:

- `feat: add Kafka consumer for eBPF events`  
- `fix: handle Neo4j connection timeout in correlator`  
- `docs: update README with ClickHouse schema`

---

## Pull Requests / Merge Requests

A good MR includes:

- Clear title (`feat: add LangGraph orchestrator for incidents`).  
- Description: motivation, list of changes, impact on installation, references to issues.  
- Tests: added/updated where appropriate.  
- Documentation: updated for new behavior.

Checklist before opening MR:

- [ ] Code formatted (Go/Python/TS).  
- [ ] Tests pass locally.  
- [ ] README / docs updated if behavior changed.  
- [ ] No secrets or credentials committed.  
- [ ] Local `./install.sh` still succeeds (for infra‑wide changes).

---

## Style and Best Practices

- **Go**: follow Effective Go; run `gofmt`; handle errors explicitly.  
- **Python**: PEP 8, type hints, `black`, `isort`, `flake8`/`mypy`.  
- **TypeScript/JS**: ESLint, Prettier, async/await style.  
- **Kubernetes manifests**: validate with `kubectl apply --dry-run=client` and `yamllint`; keep secrets in `Secret` resources, not in plain YAML. 

Documentation:

- Keep README and `README-platform.md` up to date.  
- Add comments only where logic is non‑obvious.  
- Diagrams and examples are welcome (place in `docs/`).

---

## Testing

Unit tests:

```
# Go
cd services/aiops-correlator
go test ./...

# Python
cd services/aiops-orchestrator
pytest -v

# Frontend
cd apps/webui/frontend
npm test
```

Integration tests:

```
./install.sh

kubectl get pods -A
kubectl get hpa -A
kubectl logs -n platform-aiops-correlator -l app=aiops-correlator --tail=50
```

Manual checklist:

- Kafka cluster is Ready, topics exist.  
- Correlator reads from Kafka and writes incidents/RCA to ClickHouse/Neo4j.  
- Alert suppression and model maintenance endpoints respond.  
- Web UI shows incidents, RCA graphs and metrics.  
- Remediation controller executes playbooks as expected. 

---

## Backwards Compatibility

Try to keep changes backwards‑compatible:

- HTTP APIs: adding fields is fine; removing or renaming is breaking.  
- Kafka messages: adding fields is fine; changing structure is breaking.  
- Schemas (ClickHouse, Neo4j): if you change them, provide migration guidance.

If a breaking change is necessary:

1. Discuss it in an issue.  
2. Document migration steps.  
3. Update version / changelog if applicable.  

---

## Code of Conduct

Basic principles:

- Be respectful and constructive.  
- No harassment or discrimination.  
- Focus on technical arguments, not personal attacks.

If needed, a formal Code of Conduct (for example, Contributor Covenant) can be added later.

---

## Questions and Support

Where to ask:

- Issues on Gitverse/Gitflic (or GitHub mirror) for bugs, feature requests, questions.  
- Draft MR/PR for experimental changes that need discussion.  
- Existing docs: always check `README.md`, `README-platform.md` and `docs/` first. 

Useful external resources:

- Strimzi Kafka Operator docs  
- Argo CD and Argo Rollouts docs  
- ClickHouse observability schema design and OpenTelemetry integration guides 

---

## Examples of Contributions

- Add a new ML anomaly detector and integrate it with `aiops-correlator` and ClickHouse.  
- Extend the Web UI with an RCA graph zoom/inspect tool.  
- Optimize Kafka consumer throughput and tune HPAs for AIOps services.  
- Add new SOP playbooks for specific incident patterns (OOMKilled, high latency, error‑rate spikes).

---

Thank you for helping improve Refact AIOps Platform.