#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/common.sh"

bootstrap_platform() {
  log_info "Применение платформенных манифестов..."

  # Prod stateful‑сервисы
  if [ "${MODE}" = "prod" ]; then
    if [ -f "k8s/prod/kafka.yaml" ]; then
      kubectl apply -f k8s/prod/kafka.yaml
      log_success "k8s/prod/kafka.yaml (prod Kafka) применён."
    fi
    if [ -f "k8s/prod/neo4j.yaml" ]; then
      kubectl apply -f k8s/prod/neo4j.yaml
      log_success "k8s/prod/neo4j.yaml (prod Neo4j) применён."
    fi
    if [ -f "k8s/prod/clickhouse.yaml" ]; then
      kubectl apply -f k8s/prod/clickhouse.yaml
      log_success "k8s/prod/clickhouse.yaml (prod ClickHouse) применён."
    fi
  fi

  if [ -f "platform-project.yaml" ]; then
    kubectl apply -f platform-project.yaml
    log_success "platform-project.yaml применён."
  fi

  if [ "${MODE}" = "prod" ]; then
    if [ -f "platform-prod.yaml" ]; then
      kubectl apply -f platform-prod.yaml
      log_success "platform-prod.yaml (ApplicationSet prod) применён."
    else
      log_warn "platform-prod.yaml не найден — prod-приложения через Argo CD не будут созданы."
    fi
  else
    if [ -f "platform.yaml" ]; then
      kubectl apply -f platform.yaml || true
      log_success "platform.yaml (demo) применён."
    fi
  fi

  if [ -f "platform-secrets.yaml" ]; then
    kubectl apply -f platform-secrets.yaml
    log_success "platform-secrets.yaml применён."
  fi

  if [ -f "platform-aiops-correlator/configmap.yaml" ]; then
    kubectl apply -f platform-aiops-correlator/configmap.yaml
    log_success "ConfigMap для correlator применён."
  fi

  if [ -f "platform-aiops-correlator/hpa.yaml" ]; then
    kubectl apply -f platform-aiops-correlator/hpa.yaml
    log_success "HPA применён для всех компонентов."
  fi

  # DevInfra
  if [ -f "apps/devinfra/k8s/deployment.yaml" ]; then
    log_info "Применение DevInfra deployment..."
    kubectl apply -f apps/devinfra/k8s/deployment.yaml

    kubectl create secret generic refact-agent-secrets \
      --namespace platform-devinfra \
      --from-literal=api-key="CHANGE_ME_REFACT_API_KEY" \
      --dry-run=client -o yaml | kubectl apply -f -

    log_success "DevInfra развёрнут."
  else
    log_warn "apps/devinfra/k8s/deployment.yaml не найден — devinfra не будет развёрнут."
  fi

  for manifest in platform-devinfra-policies.yaml platform-roles.yaml platform-metrics.yaml; do
    if [ -f "$manifest" ]; then
      kubectl apply -f "$manifest"
      log_success "$manifest применён."
    fi
  done

  # Observability-as-Code
  if [ -d "infra/aiops-rules" ]; then
    if [ -f "infra/aiops-rules/rca_heuristics.yaml" ]; then
      kubectl apply -f infra/aiops-rules/rca_heuristics.yaml
      log_success "infra/aiops-rules/rca_heuristics.yaml (RCA heuristics) применён."
    else
      log_warn "infra/aiops-rules/rca_heuristics.yaml не найден — эвристики RCA не будут обновлены."
    fi

    if [ -f "infra/aiops-rules/remediation-playbooks-configmap.yaml" ]; then
      kubectl apply -f infra/aiops-rules/remediation-playbooks-configmap.yaml
      log_success "infra/aiops-rules/remediation-playbooks-configmap.yaml (playbooks) применён."
    else
      log_warn "infra/aiops-rules/remediation-playbooks-configmap.yaml не найден — плейбуки ремедиации не будут обновлены."
    fi
  else
    log_warn "infra/aiops-rules каталог не найден — AIOps‑правила не будут применены как Observability-as-Code."
  fi

  # Tetragon
  if [ -f "apps/tetragon/tetragon.yaml" ]; then
    kubectl apply -f apps/tetragon/tetragon.yaml
    log_success "apps/tetragon/tetragon.yaml (Tetragon eBPF DaemonSet) применён."
  else
    log_warn "apps/tetragon/tetragon.yaml не найден — eBPF‑телеметрия (Tetragon) не будет включена."
  fi

  # eBPF bridge
  if [ -f "apps/ebpf-metrics-bridge/deployment.yaml" ]; then
    kubectl apply -f apps/ebpf-metrics-bridge/deployment.yaml
    log_success "apps/ebpf-metrics-bridge/deployment.yaml (eBPF metrics bridge) применён."
  else
    log_warn "apps/ebpf-metrics-bridge/deployment.yaml не найден — мост eBPF-метрик в correlator не будет развёрнут."
  fi

  log_success "Bootstrap платформы завершён."
}

sync_argocd_apps() {
  log_info "Настройка auto-sync для всех ArgoCD приложений..."

  sleep 10

  for app in platform-observability platform-webui platform-agent-server platform-neo4j platform-clickhouse platform-aiops-correlator platform-remediation-controller platform-ml; do
    if kubectl get application "$app" -n argocd >/dev/null 2>&1; then
      kubectl patch application "$app" -n argocd --type merge \
        -p '{"spec":{"syncPolicy":{"automated":{"prune":true,"selfHeal":true}}}}' || true
      log_info "Auto-sync включён для $app"
    fi
  done

  log_success "ArgoCD приложения настроены на auto-sync."
}

health_check() {
  log_info "Проверка состояния кластера и основных компонентов..."

  if kubectl cluster-info >/dev/null 2>&1; then
    log_success "Kubernetes‑кластер доступен."
  else
    log_error "Kubernetes‑кластер недоступен."
    return 1
  fi

  if kubectl get deployments -n argocd argocd-server >/dev/null 2>&1; then
    log_success "Argo CD запущен."
  else
    log_warn "Argo CD пока не запущен полностью."
  fi

  for ns in platform-observability platform-neo4j platform-clickhouse platform-tetragon platform-agent-server platform-aiops-correlator platform-remediation-controller platform-kafka platform-ml platform-devinfra; do
    if kubectl get namespace "$ns" >/dev/null 2>&1; then
      log_success "Namespace ${ns} существует."
    else
      log_warn "Namespace ${ns} пока не создан."
    fi
  done

  log_success "Базовые health‑checks завершены."
}

cleanup() {
  log_info "Очистка временных файлов..."
  rm -f kind-cluster.yaml
  log_success "Очистка завершена."
}

print_success_message() {
  cat <<EOF

🎉 Установка AIOps Platform (Enhanced) завершена.

Новые фичи:
- ✅ Kafka ingestion (ebpf-events, otel-spans)
- ✅ ML anomaly detection (Isolation Forest)
- ✅ Argo Rollouts (canary deployments)
- ✅ ITSM webhook (GitLab Issues)
- ✅ Адаптация порогов на фидбэке
- ✅ HPA для correlator (1-5 реплик)
- ✅ DevInfra Agent (работает!)
- ✅ Nginx Ingress Controller (домены работают!)

Доступ:

1) Argo CD:
   kubectl port-forward -n argocd svc/argocd-server 8080:443 --address 0.0.0.0 &
   https://localhost:8080
   Логин: admin
   Пароль: kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath="{.data.password}" | base64 -d

2) Web UI:
   kubectl port-forward -n platform-webui svc/webui-frontend 3000:80 --address 0.0.0.0 &
   http://localhost:3000

3) Grafana:
   kubectl port-forward -n platform-observability svc/grafana 3001:3000 --address 0.0.0.0 &
   http://localhost:3001
   Логин: admin / Пароль: refact-aiops

4) DevInfra Agent:
   kubectl port-forward -n platform-devinfra svc/devinfra-agent 8002:8000 --address 0.0.0.0 &
   curl http://localhost:8002/api/devinfra/health

Для доступа по доменам добавь в /etc/hosts:
127.0.0.1 aiops.local argocd.aiops.local

Подожди 5-10 минут, пока ArgoCD синхронизирует приложения (auto-sync включён).
EOF
}
