# Contributing to Scorching AIOps

Thank you for your interest in contributing! / Спасибо за интерес к проекту!

## How to Contribute

### Issues

- **Bug reports:** include logs, screenshots, `kubectl get pods -A` output
- **Feature requests:** describe the use case and expected behavior
- **Questions:** use Discussions, not Issues

### Pull Requests

1. Fork the repository
2. Create a feature branch: `git checkout -b feature/my-feature`
3. Make changes following the code style below
4. Test locally: `./deploy-all.sh && ./verify-all.sh`
5. Submit a PR with a clear description

### Code Style

- **Python:** PEP 8, type hints, docstrings
- **Go:** `gofmt`, standard project layout
- **TypeScript:** ESLint + Prettier (configured in repo)
- **Bash:** `shellcheck` clean, `set -euo pipefail`
- **YAML:** 2-space indent, comments for non-obvious values

### Commit Messages

```
type(scope): description

feat(orchestrator): add retry logic to verify step
fix(backend): correct Neo4j connection caching
docs(readme): update architecture diagram
```

### Architecture Decisions

Major changes should be discussed in an Issue first. The project follows:
- Microservice architecture (12 independent services)
- Event-driven communication via Kafka
- GitOps deployment via ArgoCD
- LangGraph for agent orchestration

### Development Setup

```bash
# Full platform (required for integration testing)
./deploy-all.sh

# Single service development
cd services/causal-ai-correlator
pip install -r requirements.txt
uvicorn main:app --reload --port 8080
```

---

### Как внести вклад (Русский)

1. Форкните репозиторий
2. Создайте ветку: `git checkout -b feature/моя-фича`
3. Внесите изменения, следуя стилю кода
4. Протестируйте: `./deploy-all.sh && ./verify-all.sh`
5. Создайте Pull Request с описанием
