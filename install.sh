#!/usr/bin/env bash
set -euo pipefail

# =========================
#  Simple logging helpers
# =========================
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

log_info()    { echo -e "${BLUE}ℹ${NC} $1"; }
log_warn()    { echo -e "${YELLOW}⚠${NC} $1"; }
log_success() { echo -e "${GREEN}✓${NC} $1"; }
log_error()   { echo -e "${RED}✗${NC} $1"; }

# =========================
#  1. Prerequisites
# =========================
check_prerequisites() {
  log_info "Проверка Docker и базовых утилит..."

  if ! command -v docker >/dev/null 2>&1; then
    log_error "Docker не найден в PATH – установи Docker Desktop / docker engine."
    exit 1
  fi

  if ! docker info >/dev/null 2>&1; then
    log_error "Docker daemon не запущен – запусти Docker и повтори попытку."
    exit 1
  fi

  log_success "Docker доступен и работает."
}

# =========================
#  2. Install kind/kubectl/helm (если нужно)
# =========================
install_tools() {
  log_info "Установка kind / kubectl / helm (если отсутствуют)..."

  local OS
  OS="$(uname | tr '[:upper:]' '[:lower:]')"
  local ARCH
  ARCH="$(uname -m)"
  [ "$ARCH" = "x86_64" ] && ARCH="amd64"
  [ "$ARCH" = "aarch64" ] && ARCH="arm64"

  # kind
  if ! command -v kind >/dev/null 2>&1; then
    curl -fsSLo ./kind "https://kind.sigs.k8s.io/dl/v0.23.0/kind-${OS}-${ARCH}"
    chmod +x ./kind
    sudo mv ./kind /usr/local/bin/kind
    log_success "kind установлен."
  else
    log_info "kind уже установлен, пропускаем."
  fi

  # kubectl
  if ! command -v kubectl >/dev/null 2>&1; then
    local VER
    VER="$(curl -s https://storage.googleapis.com/kubernetes-release/release/stable.txt)"
    curl -fsSLo ./kubectl "https://storage.googleapis.com/kubernetes-release/release/${VER}/bin/${OS}/${ARCH}/kubectl"
    chmod +x ./kubectl
    sudo mv ./kubectl /usr/local/bin/kubectl
    log_success "kubectl установлен."
  else
    log_info "kubectl уже установлен, пропускаем."
  fi

  # helm
  if ! command -v helm >/dev/null 2>&1; then
    curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | bash
    log_success "helm установлен."
  else
    log_info "helm уже установлен, пропускаем."
  fi
}

# =========================
#  3. Create kind cluster
# =========================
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

# =========================
#  4. Install Argo CD
# =========================
install_argocd() {
  log_info "Устанавливаем Argo CD..."

  kubectl create namespace argocd --dry-run=client -o yaml | kubectl apply -f -
  kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml

  log_info "Ждём готовности pod’ов Argo CD..."
  kubectl wait --for=condition=Available deployment/argocd-server -n argocd --timeout=300s
  kubectl wait --for=condition=Available deployment/argocd-repo-server -n argocd --timeout=300s

  log_success "Argo CD установлен и готов."
}

# =========================
#  5. Bootstrap platform (namespaces → policies → secrets → root app)
# =========================
bootstrap_platform() {
  log_info "Применяем bootstrap‑манифесты платформы..."

  # 5.1. Namespaces (обязательно ДО network‑policies/secret’ов)
  if [ -f "platform/bootstrap/namespaces.yaml" ]; then
    kubectl apply -f platform/bootstrap/namespaces.yaml
    log_success "Namespaces из platform/bootstrap/namespaces.yaml применены."
  else
    log_error "platform/bootstrap/namespaces.yaml не найден – создай файл с платформенными namespace."
    exit 1
  fi

  # 5.2. AppProject для Argo CD
  if [ -f "platform/bootstrap/argocd-project.yaml" ]; then
    kubectl apply -f platform/bootstrap/argocd-project.yaml
    log_success "AppProject platform-production применён."
  else
    log_error "platform/bootstrap/argocd-project.yaml не найден."
    exit 1
  fi

  # 5.3. NetworkPolicies
  if [ -f "platform/bootstrap/network-policies.yaml" ]; then
    kubectl apply -f platform/bootstrap/network-policies.yaml
    log_success "NetworkPolicies применены."
  else
    log_warn "platform/bootstrap/network-policies.yaml не найден – пропускаем (но это критично для безопасности)."
  fi

  # 5.4. Secrets (grafana-admin, neo4j-auth, clickhouse-auth, refact-agent-secrets)
  if [ -f "platform/bootstrap/platform-secrets.yaml" ]; then
    kubectl apply -f platform/bootstrap/platform-secrets.yaml
    log_success "Платформенные Secret’ы применены."
  else
    log_error "platform/bootstrap/platform-secrets.yaml не найден."
    exit 1
  fi

  # 5.5. Дополнительные метрики/роли (если есть)
  if [ -f "platform/bootstrap/platform-metrics.yaml" ]; then
    kubectl apply -f platform/bootstrap/platform-metrics.yaml
    log_success "Custom‑метрики Prometheus применены."
  fi

  if [ -f "platform/bootstrap/platform-roles.yaml" ]; then
    kubectl apply -f platform/bootstrap/platform-roles.yaml
    log_success "ClusterRole/RoleBinding для correlator/remediation применены."
  fi

  # 5.6. Root Application (app-of-apps → ApplicationSet)
  if [ -f "platform/bootstrap/root-app.yaml" ]; then
    kubectl apply -f platform/bootstrap/root-app.yaml
    log_success "Root Application Argo CD (platform-bootstrap) применён."
  else
    log_error "platform/bootstrap/root-app.yaml не найден – без него ApplicationSet не подтянется."
    exit 1
  fi

  log_success "Bootstrap AIOps‑платформы инициирован через Argo CD."
}

# =========================
#  6. Access info
# =========================
display_access_info() {
  cat <<EOF

🎉 AIOps Platform установлена и bootstrap запущен.

Доступ к компонентам (через port-forward):

1) Argo CD (GitOps):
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

Дальше:
- Подожди 10–15 минут, пока Argo CD подтянет все приложения из ApplicationSet.
- Зайди в Web UI и Grafana, убедись, что есть инциденты, RCA и метрики.
EOF
}

# =========================
#  7. Main
# =========================
main() {
  log_info "Запуск установки AIOps Platform (Linux + kind + Argo CD)..."
  check_prerequisites
  install_tools
  create_cluster
  install_argocd
  bootstrap_platform
  display_access_info
  log_success "Установка завершена."
}

trap 'log_error "Установка прервана."; exit 1' INT TERM
main "$@"
