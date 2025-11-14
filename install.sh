#!/usr/bin/env bash
set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

log_info()    { echo -e "${BLUE}ℹ${NC} $1"; }
log_warn()    { echo -e "${YELLOW}⚠${NC} $1"; }
log_success() { echo -e "${GREEN}✓${NC} $1"; }
log_error()   { echo -e "${RED}✗${NC} $1"; }

check_prerequisites() {
  log_info "Проверка Docker..."
  if ! command -v docker >/dev/null 2>&1; then
    log_error "Docker не найден в PATH."
    exit 1
  fi
  if ! docker info >/dev/null 2>&1; then
    log_error "Docker daemon не запущен."
    exit 1
  fi
  log_success "Docker доступен и работает."
}

install_tools() {
  log_info "Проверка/установка kind / kubectl / helm..."

  local OS ARCH
  OS="$(uname | tr '[:upper:]' '[:lower:]')"
  ARCH="$(uname -m)"
  [ "$ARCH" = "x86_64" ] && ARCH="amd64"
  [ "$ARCH" = "aarch64" ] && ARCH="arm64"

  if ! command -v kind >/dev/null 2>&1; then
    curl -fsSLo ./kind "https://kind.sigs.k8s.io/dl/v0.23.0/kind-${OS}-${ARCH}"
    chmod +x ./kind
    sudo mv ./kind /usr/local/bin/kind
    log_success "kind установлен."
  else
    log_info "kind уже установлен."
  fi

  if ! command -v kubectl >/dev/null 2>&1; then
    local VER
    VER="$(curl -s https://storage.googleapis.com/kubernetes-release/release/stable.txt)"
    curl -fsSLo ./kubectl "https://storage.googleapis.com/kubernetes-release/release/${VER}/bin/${OS}/${ARCH}/kubectl"
    chmod +x ./kubectl
    sudo mv ./kubectl /usr/local/bin/kubectl
    log_success "kubectl установлен."
  else
    log_info "kubectl уже установлен."
  fi

  if ! command -v helm >/dev/null 2>&1; then
    curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | bash
    log_success "helm установлен."
  else
    log_info "helm уже установлен."
  fi
}

create_cluster() {
  local CLUSTER_NAME="aiops-platform"

  if kind get clusters 2>/dev/null | grep -q "^${CLUSTER_NAME}\$"; then
    log_warn "Кластер kind \"${CLUSTER_NAME}\" уже существует – пропускаем создание."
    return
  fi

  log_info "Создаём kind‑кластер \"${CLUSTER_NAME}\"..."

  cat > kind-config.yaml <<EOF
kind: Cluster
apiVersion: kind.x-k8s.io/v1alpha4
name: ${CLUSTER_NAME}
nodes:
- role: control-plane
  kubeadmConfigPatches:
  - |
    kind: InitConfiguration
    nodeRegistration:
      kubeletExtraArgs:
        node-labels: "ingress-ready=true"
  extraPortMappings:
  - containerPort: 80
    hostPort: 80
    protocol: TCP
  - containerPort: 443
    hostPort: 443
    protocol: TCP
  - containerPort: 30007
    hostPort: 30007
    protocol: TCP
EOF

  kind create cluster --config kind-config.yaml
  kubectl wait --for=condition=Ready nodes --all --timeout=300s

  log_success "kind‑кластер \"${CLUSTER_NAME}\" создан и готов."
}

install_argocd() {
  log_info "Устанавливаем Argo CD (официальный манифест)..."

  kubectl create namespace argocd --dry-run=client -o yaml | kubectl apply -f -
  kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml

  log_info "Ждём готовности pod’ов Argo CD..."
  kubectl wait --for=condition=Available deployment/argocd-server -n argocd --timeout=300s
  kubectl wait --for=condition=Available deployment/argocd-repo-server -n argocd --timeout=300s

  log_success "Argo CD установлен и готов."
}

install_opentelemetry_operator() {
  log_info "Устанавливаем OpenTelemetry Operator (CRD для OpenTelemetryCollector, без cert-manager)..."

  # Добавляем репозиторий и обновляем индекс
  helm repo add open-telemetry https://open-telemetry.github.io/opentelemetry-helm-charts >/dev/null 2>&1 || true
  helm repo update >/dev/null 2>&1 || true

  # Устанавливаем оператор:
  # - без зависимости от cert-manager
  # - с автогенерацией self-signed сертификата
  helm upgrade --install opentelemetry-operator open-telemetry/opentelemetry-operator \
    --namespace opentelemetry-operator-system \
    --create-namespace \
    --set admissionWebhooks.certManager.enabled=false \
    --set admissionWebhooks.autoGenerateCert.enabled=true

  # Ждём готовности pod'ов по лейблу инстанса, а не по жёсткому имени Deployment
  log_info "Ждём готовности pods OpenTelemetry Operator..."
  kubectl wait --for=condition=Ready pod \
    -n opentelemetry-operator-system \
    -l "app.kubernetes.io/instance=opentelemetry-operator" \
    --timeout=300s

  log_success "OpenTelemetry Operator установлен и готов (CRD opentelemetry.io/* доступны)."
}

build_and_load_local_images() {
  log_info "Собираем локальные образы aiops-correlator, remediation-controller и webui-frontend и грузим их в kind..."

  # 1) aiops-correlator
  docker build -t aiops-correlator-local ./services/aiops-correlator
  kind load docker-image aiops-correlator-local --name aiops-platform

  # 2) remediation-controller
  docker build -t remediation-controller-local ./services/remediation-controller
  kind load docker-image remediation-controller-local --name aiops-platform

  # 3) webui-frontend (Next.js)
  docker build -t aiops-webui-local ./apps/webui/frontend
  kind load docker-image aiops-webui-local --name aiops-platform

  docker build -t devinfra-agent-local ./services/devinfra_agent
  kind load docker-image devinfra-agent-local --name aiops-platform

  log_success "Локальные образы загружены в kind (aiops-correlator-local, remediation-controller-local, aiops-webui-local)."
}

bootstrap_platform() {
  log_info "Применяем платформенные манифесты..."

  # 1. AppProject (желателен, но не обязателен)
  if [ -f "platform-project.yaml" ]; then
    kubectl apply -f platform-project.yaml
    log_success "platform-project.yaml (AppProject platform-production) применён."
  else
    log_warn "platform-project.yaml не найден – Argo CD будет использовать project=default, пока не добавишь AppProject."
  fi

  # 2. Основной platform.yaml: namespaces + ApplicationSet + часть RBAC/NP/дашбордов
  if [ -f "platform.yaml" ]; then
    if ! kubectl apply -f platform.yaml; then
      log_warn "Некоторые ресурсы из platform.yaml не применились (например, HelmChart) – это ожидаемо, продолжаем."
    fi
    log_success "platform.yaml применён."
  else
    log_error "platform.yaml не найден – без него не создадутся namespaces и ApplicationSet."
    exit 1
  fi

  # 3. Секреты (grafana-admin, neo4j-auth, clickhouse-auth, refact-agent-secrets)
  if [ -f "platform-secrets.yaml" ]; then
    kubectl apply -f platform-secrets.yaml
    log_success "platform-secrets.yaml применён."
  else
    log_warn "platform-secrets.yaml не найден – Neo4j/ClickHouse/Grafana/агент могут не стартовать."
  fi

  # 4. Дополнительные сетевые политики
  if [ -f "platform-policies.yaml" ]; then
    kubectl apply -f platform-policies.yaml
    log_success "platform-policies.yaml применён."
  fi

  # 5. Custom Prometheus metrics
  if [ -f "platform-metrics.yaml" ]; then
    kubectl apply -f platform-metrics.yaml
    log_success "platform-metrics.yaml применён."
  fi

  # 6. RBAC (correlator, remediation-controller)
  if [ -f "platform-roles.yaml" ]; then
    kubectl apply -f platform-roles.yaml
    log_success "platform-roles.yaml применён."
  fi

  log_success "Bootstrap AIOps‑платформы завершён (ApplicationSet уже в кластере)."
}

display_access_info() {
  cat <<EOF

🎉 AIOps Platform установлена и bootstrap применён.

Доступ:

1) Argo CD:
   kubectl port-forward -n argocd svc/argocd-server 8080:443 --address 0.0.0.0 &
   Открыть: https://localhost:8080
   Логин:    admin
   Пароль:   \$(kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath="{.data.password}" | base64 -d)

2) Web UI:
   kubectl port-forward -n platform-webui svc/webui-frontend 3000:80 --address 0.0.0.0 &
   Открыть: http://localhost:3000

3) Grafana:
   kubectl port-forward -n platform-observability svc/grafana 3001:3000 --address 0.0.0.0 &
   Открыть:  http://localhost:3001
   Логин:    admin
   Пароль:   refact-aiops

Подожди 10–15 минут, пока Argo CD через ApplicationSet развернёт все приложения.
EOF
}

main() {
  log_info "Запуск установки AIOps Platform (Linux + kind + Argo CD + platform.yaml)..."
  check_prerequisites
  install_tools
  create_cluster
  install_argocd
  install_opentelemetry_operator
  build_and_load_local_images 
  bootstrap_platform
  display_access_info
  log_success "Установка завершена."
}

trap 'log_error "Установка прервана."; exit 1' INT TERM
main "$@"
