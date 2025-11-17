#!/usr/bin/env bash
set -euo pipefail

# ===============================
#  AIOps Platform Installer (Linux / WSL2)
# ===============================

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'  # No Color

# Simple TUI prompt
prompt() {
  local p="$1"
  local d="$2"
  local v
  read -rp "$p [$d]: " v
  echo "${v:-$d}"
}

# Logging
log_info()    { echo -e "${BLUE}ℹ${NC} $1"; }
log_success() { echo -e "${GREEN}✓${NC} $1"; }
log_warn()    { echo -e "${YELLOW}⚠${NC} $1"; }
log_error()   { echo -e "${RED}✗${NC} $1"; }

# -------------------------------
# 1. Prerequisites
# -------------------------------
check_prerequisites() {
  log_info "Проверка Docker и свободного места..."

  if ! command -v docker >/dev/null 2>&1; then
    log_error "Docker не найден в PATH. Установи Docker и перезапусти скрипт."
    exit 1
  fi

  if ! docker info >/dev/null 2>&1; then
    log_error "Docker daemon не запущен. Запусти Docker Desktop/daemon."
    exit 1
  fi

  # WSL2 detection (не критично, просто для информации)
  if grep -qi microsoft /proc/version 2>/dev/null; then
    log_info "Обнаружен WSL2 — установка будет выполняться внутри WSL."
  fi

  # Проверка свободного места (минимум ~10 ГБ)
  local available_blocks
  available_blocks=$(df / | awk 'NR==2 {print $4}')
  if [ "$available_blocks" -lt 10485760 ]; then
    log_warn "Свободного места < 10ГБ. Возможны проблемы при сборке образов и установке."
  fi

  log_success "Проверка предпосылок пройдена."
}

# -------------------------------
# 2. Установка kind / kubectl / helm / Go / Node.js
# -------------------------------
install_tools() {
  log_info "Проверка/установка kind, kubectl, helm, Go, Node.js..."

  local OS ARCH
  OS="$(uname | tr '[:upper:]' '[:lower:]')"
  ARCH="$(uname -m)"
  [ "$ARCH" = "x86_64" ] && ARCH="amd64"
  [ "$ARCH" = "aarch64" ] && ARCH="arm64"

  # kind
  if ! command -v kind >/dev/null 2>&1; then
    log_info "Устанавливаем kind..."
    curl -fsSLo ./kind "https://kind.sigs.k8s.io/dl/v0.23.0/kind-${OS}-${ARCH}"
    chmod +x ./kind
    sudo mv ./kind /usr/local/bin/kind
    log_success "kind установлен."
  else
    log_info "kind уже установлен."
  fi

  # kubectl
  if ! command -v kubectl >/dev/null 2>&1; then
    log_info "Устанавливаем kubectl..."
    local VER
    VER="$(curl -s https://storage.googleapis.com/kubernetes-release/release/stable.txt)"
    curl -fsSLo ./kubectl "https://storage.googleapis.com/kubernetes-release/release/${VER}/bin/${OS}/${ARCH}/kubectl"
    chmod +x ./kubectl
    sudo mv ./kubectl /usr/local/bin/kubectl
    log_success "kubectl установлен."
  else
    log_info "kubectl уже установлен."
  fi

  # helm
  if ! command -v helm >/dev/null 2>&1; then
    log_info "Устанавливаем Helm..."
    curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | bash
    log_success "helm установлен."
  else
    log_info "helm уже установлен."
  fi

  # Go (для сборки Go‑сервисов)
  if ! command -v go >/dev/null 2>&1; then
    log_info "Устанавливаем Go..."
    wget -q https://golang.org/dl/go1.21.0.linux-amd64.tar.gz -O /tmp/go1.21.0.linux-amd64.tar.gz
    sudo tar -C /usr/local -xzf /tmp/go1.21.0.linux-amd64.tar.gz
    export PATH=$PATH:/usr/local/go/bin
    if ! grep -q "/usr/local/go/bin" "$HOME/.bashrc" 2>/dev/null; then
      echo 'export PATH=$PATH:/usr/local/go/bin' >> "$HOME/.bashrc"
    fi
    log_success "Go установлен."
  else
    log_info "Go уже установлен."
  fi

  # Node.js (для web‑UI)
  if ! command -v node >/dev/null 2>&1; then
    log_info "Устанавливаем Node.js 18..."
    curl -fsSL https://deb.nodesource.com/setup_18.x | sudo -E bash -
    sudo apt-get install -y nodejs
    log_success "Node.js установлен."
  else
    log_info "Node.js уже установлен."
  fi

  log_success "Все инструменты установлены."
}

# -------------------------------
# 3. Сборка сервисов (Docker‑образы)
# -------------------------------
build_services() {
  log_info "Сборка всех сервисов (Docker‑образы)..."

  # AIOps correlator
  log_info "Сборка AIOps correlator..."
  cd services/aiops-correlator
  if [ ! -f "go.mod" ]; then
    log_error "services/aiops-correlator/go.mod не найден — проверь репозиторий."
    exit 1
  fi
  go mod download
  CGO_ENABLED=0 GOOS=linux go build -o aiops-correlator main.go
  docker build -t ghcr.io/your-org/aiops-correlator:latest .
  cd ../..

  # remediation-controller
  log_info "Сборка remediation-controller..."
  cd services/remediation-controller
  if [ ! -f "go.mod" ]; then
    log_error "services/remediation-controller/go.mod не найден."
    exit 1
  fi
  go mod download
  CGO_ENABLED=0 GOOS=linux go build -o remediation-controller main.go
  docker build -t ghcr.io/your-org/remediation-controller:latest .
  cd ../..

  # MCP AIOps server
  log_info "Сборка MCP AIOps server..."
  cd services/mcp-aiops-server
  if [ -f "requirements.txt" ]; then
    pip3 install -r requirements.txt
  fi
  docker build -t ghcr.io/your-org/mcp-aiops-server:latest .
  cd ../..

  # Web UI backend (FastAPI)
  log_info "Сборка Web UI backend..."
  cd apps/webui/backend
  if [ -f "Dockerfile" ]; then
    docker build -t ghcr.io/your-org/aiops-webui-backend:latest .
  else
    log_warn "apps/webui/backend/Dockerfile не найден — backend не будет собран."
  fi
  cd ../../..

  # Web UI (Next.js)
  log_info "Сборка Web UI (frontend)..."
  cd apps/webui/frontend
  if [ -f "package.json" ]; then
    npm ci
    npm run build
    docker build -t ghcr.io/your-org/aiops-webui:latest .
  else
    log_warn "apps/webui/frontend/package.json не найден — фронт не будет собран."
  fi
  cd ../../..

  log_success "Все сервисы успешно собраны."
}

# -------------------------------
# 4. Конфигурация платформы (platform-config.yaml)
# -------------------------------
# Глобальные переменные для паролей/кластера
CLUSTER_NAME=""
DOMAIN=""
MODE=""
ADMIN_USER=""
ADMIN_EMAIL=""
GRAFANA_PASSWORD=""
NEO4J_PASSWORD=""

configure_platform() {
  log_info "Интерактивная конфигурация платформы..."

  CLUSTER_NAME=$(prompt "Cluster name" "aiops-platform")
  DOMAIN=$(prompt "Domain" "aiops.local")
  ADMIN_USER=$(prompt "Admin username" "admin")
  ADMIN_EMAIL=$(prompt "Admin email" "admin@${DOMAIN}")
  MODE=$(prompt "Mode (demo/prod)" "demo")

  # Надёжные пароли
  GRAFANA_PASSWORD=$(openssl rand -base64 12 2>/dev/null || date +%s | sha256sum | base64 | head -c 12)
  NEO4J_PASSWORD=$(openssl rand -base64 12 2>/dev/null || date +%s | sha256sum | base64 | head -c 12)

  cat > platform-config.yaml <<EOF
cluster:
  name: ${CLUSTER_NAME}
  domain: ${DOMAIN}
  mode: ${MODE}

auth:
  admin_user: ${ADMIN_USER}
  admin_email: ${ADMIN_EMAIL}
  grafana_password: ${GRAFANA_PASSWORD}
  neo4j_password: ${NEO4J_PASSWORD}

features:
  ebpf_tracing: true
  autonomous_remediation: true
  rca_correlation: true
  agent_integration: true
  mcp_servers: true

metrics:
  mttr_target: 15
  rca_accuracy_target: 85
  autonomy_target: 70
  noise_reduction_target: 50
EOF

  log_success "Конфигурация сохранена в platform-config.yaml."
}

# -------------------------------
# 5. Создание кластера kind
# -------------------------------
create_cluster() {
  log_info "Создание Kubernetes‑кластера kind \"${CLUSTER_NAME}\"..."

  if kind get clusters 2>/dev/null | grep -q "^${CLUSTER_NAME}\$"; then
    log_warn "Кластер kind \"${CLUSTER_NAME}\" уже существует — пропускаем создание."
    return
  fi

  cat > kind-cluster.yaml <<EOF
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
  - containerPort: 3000
    hostPort: 3000
    protocol: TCP
  - containerPort: 8000
    hostPort: 8000
    protocol: TCP
EOF

  kind create cluster --config kind-cluster.yaml
  kubectl wait --for=condition=Ready nodes --all --timeout=300s

  log_success "Кластер kind \"${CLUSTER_NAME}\" создан."
}

# -------------------------------
# 6. metrics-server (для HPA)
# -------------------------------
install_metrics_server() {
  log_info "Установка metrics-server..."

  if kubectl -n kube-system get deploy metrics-server >/dev/null 2>&1; then
    log_info "metrics-server уже установлен — пропускаем."
    return 0
  fi

  if [ ! -f "apps/metrics-server/metrics-server.yaml" ]; then
    log_warn "apps/metrics-server/metrics-server.yaml не найден — пропускаем установку metrics-server."
    return 0
  fi

  kubectl apply -f apps/metrics-server/metrics-server.yaml

  log_info "Ожидание готовности metrics-server..."
  if ! kubectl -n kube-system rollout status deploy/metrics-server --timeout=180s; then
    log_warn "metrics-server не успел перейти в Ready за 180 секунд, HPA могут быть Degraded."
    return 0
  fi

  log_success "metrics-server установлен."
}

# -------------------------------
# 7. Установка Argo CD
# -------------------------------
install_argocd() {
  log_info "Установка Argo CD..."

  kubectl create namespace argocd --dry-run=client -o yaml | kubectl apply -f -
  kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml

  log_info "Ожидание готовности Argo CD..."
  kubectl wait -n argocd --for=condition=available deployment/argocd-server --timeout=300s
  kubectl wait -n argocd --for=condition=available deployment/argocd-repo-server --timeout=300s

  # Ingress (опционально, под nginx ingress)
  kubectl apply -n argocd -f - <<EOF
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: argocd-server
  annotations:
    nginx.ingress.kubernetes.io/backend-protocol: "HTTPS"
    nginx.ingress.kubernetes.io/ssl-passthrough: "true"
spec:
  ingressClassName: nginx
  rules:
  - host: "argocd.${DOMAIN}"
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: argocd-server
            port:
              name: https
EOF

  log_success "Argo CD установлен и сконфигурирован."
}

# -------------------------------
# 8. OpenTelemetry Operator
# -------------------------------
install_opentelemetry_operator() {
  log_info "Установка OpenTelemetry Operator из GitVerse Helm-репозитория..."

  kubectl create namespace opentelemetry-operator-system \
    --dry-run=client -o yaml | kubectl apply -f - || true

  if ! helm repo list 2>/dev/null | grep -q '^otel-local'; then
    log_info "Добавляем Helm-репозиторий otel-local (GitVerse)..."
    if ! helm repo add otel-local https://gitverse.ru/api/packages/necrustulum/helm; then
      log_warn "Не удалось добавить репозиторий otel-local — пропускаем установку OpenTelemetry Operator."
      return 0
    fi
  fi

  if ! helm repo update; then
    log_warn "Не удалось обновить Helm-репозитории — пропускаем установку OpenTelemetry Operator."
    return 0
  fi

  if ! helm upgrade --install opentelemetry-operator \
      otel-local/opentelemetry-operator \
      --version 0.99.0 \
      --namespace opentelemetry-operator-system \
      --create-namespace \
      --set admissionWebhooks.certManager.enabled=false \
      --set admissionWebhooks.autoGenerateCert.enabled=true; then
    log_warn "Не удалось установить OpenTelemetry Operator — платформа продолжит работу без него."
    return 0
  fi

  log_info "Ожидание готовности OpenTelemetry Operator..."
  if ! kubectl wait --for=condition=Ready pod \
      -n opentelemetry-operator-system \
      -l "app.kubernetes.io/instance=opentelemetry-operator" \
      --timeout=300s; then
    log_warn "Поды OpenTelemetry Operator не успели перейти в Ready — продолжим установку без ожидания."
    return 0
  fi

  log_success "OpenTelemetry Operator установлен (GitVerse)."
}

# -------------------------------
# 9. Загрузка Docker‑образов в kind
# -------------------------------
load_images_to_kind() {
  log_info "Загрузка Docker‑образов в kind‑кластер \"${CLUSTER_NAME}\"..."

  local images=(
    "ghcr.io/your-org/aiops-correlator:latest"
    "ghcr.io/your-org/remediation-controller:latest"
    "ghcr.io/your-org/mcp-aiops-server:latest"
    "ghcr.io/your-org/aiops-webui:latest"
    "ghcr.io/your-org/aiops-webui-backend:latest"
  )

  for image in "${images[@]}"; do
    if docker image inspect "$image" >/dev/null 2>&1; then
      kind load docker-image "$image" --name "${CLUSTER_NAME}"
      log_success "Образ загружен в kind: ${image}"
    else
      log_warn "Образ ${image} не найден локально — пропускаем."
    fi
  done
}

# -------------------------------
# 10. Bootstrap платформы (platform*.yaml)
# -------------------------------
bootstrap_platform() {
  log_info "Применение платформенных манифестов..."

  if [ -f "platform-project.yaml" ]; then
    kubectl apply -f platform-project.yaml
    log_success "platform-project.yaml (AppProject) применён."
  else
    log_warn "platform-project.yaml не найден — будет использован ArgoCD project=default."
  fi

  if [ -f "platform.yaml" ]; then
    if ! kubectl apply -f platform.yaml; then
      log_warn "Некоторые ресурсы из platform.yaml (например, HelmChart) могли не примениться — продолжаем."
    fi
    log_success "platform.yaml применён."
  else
    log_error "platform.yaml не найден — без него не создадутся namespaces и ApplicationSet."
    exit 1
  fi

  if [ -f "platform-secrets.yaml" ]; then
    kubectl apply -f platform-secrets.yaml
    log_success "platform-secrets.yaml применён."
  else
    log_warn "platform-secrets.yaml не найден — Neo4j/ClickHouse/Grafana/агент могут не стартовать."
  fi

  if [ -f "platform-devinfra-policies.yaml" ]; then
    kubectl apply -f platform-devinfra-policies.yaml
    log_success "platform-devinfra-policies.yaml применён."
  fi

  if [ -f "platform-roles.yaml" ]; then
    kubectl apply -f platform-roles.yaml
    log_success "platform-roles.yaml применён."
  fi

  if [ -f "platform-metrics.yaml" ]; then
    kubectl apply -f platform-metrics.yaml
    log_success "platform-metrics.yaml применён."
  fi

  log_success "Bootstrap AIOps‑платформы завершён (ApplicationSet уже в кластере)."
}

# -------------------------------
# 11. Health‑check
# -------------------------------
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

  for ns in platform-observability platform-neo4j platform-clickhouse platform-tetragon platform-agent-server platform-aiops-correlator platform-remediation-controller; do
    if kubectl get namespace "$ns" >/dev/null 2>&1; then
      log_success "Namespace ${ns} существует."
    else
      log_warn "Namespace ${ns} пока не создан."
    fi
  done

  log_success "Базовые health‑checks завершены."
}

# -------------------------------
# 12. Cleanup временных файлов
# -------------------------------
cleanup() {
  log_info "Очистка временных файлов..."
  rm -f kind-cluster.yaml platform-config.yaml
  log_success "Очистка завершена."
}

# -------------------------------
# 13. Основной поток установки
# -------------------------------
run_install() {
  log_info "Запуск установки AIOps Platform..."

  check_prerequisites
  install_tools
  configure_platform
  create_cluster
  build_services
  load_images_to_kind
  install_metrics_server
  install_argocd
  install_opentelemetry_operator
  bootstrap_platform
  health_check

  cat <<EOF

🎉 Установка AIOps Platform завершена.

Доступ:

1) Argo CD:
   kubectl port-forward -n argocd svc/argocd-server 8080:443 --address 0.0.0.0 &
   Открыть: https://localhost:8080
   Логин:    admin
   Пароль:   <смотри secret argocd-initial-admin-secret>

   kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath="{.data.password}" | base64 -d; echo

2) Web UI:
   kubectl port-forward -n platform-webui svc/webui-frontend 3000:80 --address 0.0.0.0 &
   Открыть: http://localhost:3000

3) Grafana:
   kubectl port-forward -n platform-observability svc/grafana 3001:3000 --address 0.0.0.0 &
   Открыть:  http://localhost:3001
   Логин:    admin
   Пароль:   refact-aiops (или см. platform-secrets.yaml)

Подожди 10–15 минут, пока Argo CD через ApplicationSet развернёт все приложения.
EOF

  log_success "Установка завершена."
}

# -------------------------------
# CLI: --help / --health / --cleanup
# -------------------------------
main() {
  local arg="${1:-}"

  case "${arg}" in
    -h|--help)
      cat <<EOF
AIOps Platform Installer

Usage: $0 [OPTIONS]

Options:
  -h, --help      Показать эту справку
  --health        Запустить только health‑checks
  --cleanup       Удалить временные файлы (kind-cluster.yaml, platform-config.yaml)

Без аргументов скрипт выполняет полную установку:
  1. Проверка Docker и инструментов
  2. Установка kind / kubectl / helm / Go / Node.js
  3. Интерактивная конфигурация платформы
  4. Создание kind‑кластера
  5. Сборка всех сервисов и загрузка образов в kind
  6. Установка metrics-server, Argo CD и OpenTelemetry Operator
  7. Применение platform*.yaml
  8. Базовые health‑checks
EOF
      ;;
    --health)
      health_check
      ;;
    --cleanup)
      cleanup
      ;;
    *)
      run_install
      ;;
  esac
}

trap 'log_error "Установка прервана."; exit 1' INT TERM
main "${1:-}"
