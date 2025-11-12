# AIOps Platform на базе Refact

Платформа GitOps для автономного реагирования на инциденты с RCA на eBPF+OTel.

## Быстрый старт

```bash
# Linux / WSL2
pwsh -File hack/install.ps1 -Mode demo -Domain aiops.local -RepoURL "https://github.com/YOUR_ORG/refact"

# Доступ
# Grafana: http://grafana.aiops.local  (admin/admin)
# Argo CD: https://argocd.aiops.local  (admin/argocd-server-pod-name)
# Neo4j: http://neo4j.aiops.local:7474
```

## Архитектура

- **GitOps**: Argo CD ApplicationSet bootstrap
- **Наблюдаемость**: OTel → ClickHouse, Prometheus, Grafana
- **RCA**: eBPF (Tetragon) ↔ OTel корреляция → граф Neo4j
- **Ремедиация**: Argo Rollouts canary + плейбуки SOP
- **Агент**: Refact MCP сервер для использования инструментов
- **UI**: Next.js + FastAPI веб-панель
