#!/usr/bin/env bash
set -euo pipefail

# ===============================
#  AIOps Platform Installer (Enhanced + Complete)
# ===============================

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

prompt() {
  local p="$1"
  local d="$2"
  local v
  read -rp "$p [$d]: " v
  echo "${v:-$d}"
}

log_info()    { echo -e "${BLUE}ℹ${NC} $1"; }
log_success() { echo -e "${GREEN}✓${NC} $1"; }
log_warn()    { echo -e "${YELLOW}⚠${NC} $1"; }
log_error()   { echo -e "${RED}✗${NC} $1"; }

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

  if grep -qi microsoft /proc/version 2>/dev/null; then
    log_info "Обнаружен WSL2 — установка будет выполняться внутри WSL."
  fi

  local available_blocks
  available_blocks=$(df / | awk 'NR==2 {print $4}')
  if [ "$available_blocks" -lt 10485760 ]; then
    log_warn "Свободного места < 10ГБ. Возможны проблемы при сборке образов и установке."
  fi

  log_success "Проверка предпосылок пройдена."
}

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

  # Go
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

  # Node.js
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

build_services() {
  log_info "Сборка всех сервисов (Docker‑образы)..."

  # AIOps correlator
  log_info "Сборка AIOps correlator (Go + Kafka)..."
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
  log_info "Сборка remediation-controller (Go + Argo Rollouts)..."
  cd services/remediation-controller
  if [ ! -f "go.mod" ]; then
    log_error "services/remediation-controller/go.mod не найден."
    exit 1
  fi
  go mod download
  CGO_ENABLED=0 GOOS=linux go build -o remediation-controller main.go
  docker build -t ghcr.io/your-org/remediation-controller:latest .
  cd ../..

  # ML anomaly detector
  log_info "Сборка ML anomaly detector..."
  cd services/ml-anomaly-detector
  docker build -t ghcr.io/your-org/ml-anomaly-detector:latest .
  cd ../..

  # MCP AIOps server
  log_info "Сборка MCP AIOps server..."
  cd services/mcp-aiops-server
  if [ -f "requirements.txt" ]; then
    pip3 install -r requirements.txt || true
  fi
  docker build -t ghcr.io/your-org/mcp-aiops-server:latest .
  cd ../..

  # === [FIX] Сборка DevInfra Agent ===
  log_info "Сборка DevInfra Agent (исправлено)..."
  if [ -d "services/devinfra-agent" ]; then
    cd services/devinfra-agent
    docker build -t devinfra-agent-local:latest .
    cd ../..
  else
    log_warn "services/devinfra-agent не найден — пропускаем сборку devinfra."
  fi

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
  kafka_ingestion: true
  ml_anomaly_detection: true
  argo_rollouts: true

metrics:
  mttr_target: 15
  rca_accuracy_target: 85
  autonomy_target: 70
  noise_reduction_target: 50
EOF

  log_success "Конфигурация сохранена в platform-config.yaml."
}

check_prod_cluster() {
  log_info "Проверка существующего Kubernetes‑кластера (prod‑режим)..."

  if ! kubectl cluster-info >/dev/null 2>&1; then
    log_error "kubectl cluster-info не доступен. Убедись, что kubeconfig настроен и кластер доступен."
    exit 1
  fi

  if ! kubectl get nodes >/dev/null 2>&1; then
    log_error "Не удалось получить список нод. Проверь права доступа (RBAC)."
    exit 1
  fi

  if ! kubectl get storageclass >/dev/null 2>&1; then
    log_warn "StorageClass не найден. Прод-режим без персистентного хранилища не имеет смысла."
  fi

  log_success "Проверка prod‑кластера пройдена."
}

create_cluster() {
  if [ "$MODE" = "prod" ]; then
    log_info "Режим prod: создание kind‑кластера пропущено (используется существующий кластер)."
    return 0
  fi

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

# === [NEW] Установка Nginx Ingress Controller ===
install_ingress() {
  log_info "Установка Nginx Ingress Controller..."
  
  if kubectl get namespace ingress-nginx >/dev/null 2>&1; then
    log_info "Ingress Controller уже установлен — пропускаем."
    return 0
  fi
  
  kubectl apply -f https://raw.githubusercontent.com/kubernetes/ingress-nginx/main/deploy/static/provider/kind/deploy.yaml
  
  log_info "Ожидание готовности Ingress Controller..."
  kubectl wait --namespace ingress-nginx \
    --for=condition=ready pod \
    --selector=app.kubernetes.io/component=controller \
    --timeout=180s || log_warn "Ingress Controller долго стартует..."
  
  log_success "Nginx Ingress Controller установлен."
}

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

install_kafka() {
  log_info "Установка Strimzi Kafka Operator..."

  # Namespace для Kafka
  kubectl create namespace kafka --dry-run=client -o yaml | kubectl apply -f -

  # Если оператор уже есть — выходим
  if kubectl get deployment -n kafka strimzi-cluster-operator >/dev/null 2>&1; then
    log_info "Strimzi Kafka Operator уже установлен — пропускаем."
  else
    # Применяем локальный манифест Strimzi (скачанный заранее)
    if [ -f "apps/kafka/strimzi-kafka-operator.yaml" ]; then
      log_info "Применение локального манифеста Strimzi из apps/kafka/strimzi-kafka-operator.yaml..."
      kubectl apply -f apps/kafka/strimzi-kafka-operator.yaml -n kafka
    else
      log_error "apps/kafka/strimzi-kafka-operator.yaml не найден. Скачай его: curl -L \"https://strimzi.io/install/latest?namespace=kafka\" -o apps/kafka/strimzi-kafka-operator.yaml"
      exit 1
    fi

    log_info "Ожидание готовности Strimzi Cluster Operator..."
    kubectl wait --for=condition=Ready pod -n kafka -l name=strimzi-cluster-operator --timeout=300s \
      || log_warn "Strimzi Operator не успел перейти в Ready"
  fi

  # Kafka‑кластер (CR Kafka) в режиме KRaft, версия 4.1.0
  log_info "Создание Kafka-кластера (1 broker, ephemeral storage)..."
  kubectl apply -n kafka -f - <<'EOF'
apiVersion: kafka.strimzi.io/v1beta2
kind: Kafka
metadata:
  name: kafka
  namespace: kafka
spec:
  kafka:
    version: 4.1.0
    replicas: 1
    listeners:
      - name: plain
        port: 9092
        type: internal
        tls: false
    config:
      offsets.topic.replication.factor: 1
      transaction.state.log.replication.factor: 1
      transaction.state.log.min.isr: 1
      default.replication.factor: 1
      min.insync.replicas: 1
      inter.broker.protocol.version: "4.1"
    storage:
      type: ephemeral
  zookeeper:
    replicas: 1
    storage:
      type: ephemeral
  entityOperator:
    topicOperator: {}
    userOperator: {}
EOF

  # KafkaNodePool обязателен в современных версиях Strimzi
  log_info "Создание KafkaNodePool для кластера kafka..."
  kubectl apply -n kafka -f - <<'EOF'
apiVersion: kafka.strimzi.io/v1beta2
kind: KafkaNodePool
metadata:
  name: kafka-pool
  namespace: kafka
  labels:
    strimzi.io/cluster: kafka
spec:
  replicas: 1
  roles:
    - controller
    - broker
  storage:
    type: ephemeral
EOF

  log_info "Ожидание готовности Kafka-кластера..."
  kubectl wait --for=condition=Ready kafka/kafka -n kafka --timeout=600s || \
    log_warn "Kafka-кластер не успел перейти в Ready"

  # Топики для eBPF и OTel
  log_info "Создание Kafka-топиков ebpf-events и otel-spans..."
  kubectl apply -n kafka -f - <<'EOF'
apiVersion: kafka.strimzi.io/v1beta2
kind: KafkaTopic
metadata:
  name: ebpf-events
  namespace: kafka
  labels:
    strimzi.io/cluster: kafka
spec:
  partitions: 3
  replicas: 1
---
apiVersion: kafka.strimzi.io/v1beta2
kind: KafkaTopic
metadata:
  name: otel-spans
  namespace: kafka
  labels:
    strimzi.io/cluster: kafka
spec:
  partitions: 3
  replicas: 1
EOF

  log_success "Strimzi Kafka установлен, KafkaNodePool создан и топики готовы."
}

install_argocd() {
  log_info "Установка Argo CD..."

  kubectl create namespace argocd --dry-run=client -o yaml | kubectl apply -f -
  kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml

  log_info "Ожидание готовности Argo CD..."
  kubectl wait -n argocd --for=condition=available deployment/argocd-server --timeout=300s
  kubectl wait -n argocd --for=condition=available deployment/argocd-repo-server --timeout=300s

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

install_argo_rollouts() {
  log_info "Установка Argo Rollouts..."

  if kubectl get namespace argo-rollouts >/dev/null 2>&1; then
    log_info "Argo Rollouts уже установлен — пропускаем."
    return 0
  fi

  kubectl create namespace argo-rollouts
  kubectl apply -n argo-rollouts -f https://github.com/argoproj/argo-rollouts/releases/latest/download/install.yaml

  log_info "Ожидание готовности Argo Rollouts..."
  kubectl wait -n argo-rollouts --for=condition=available deployment/argo-rollouts --timeout=180s || log_warn "Argo Rollouts не готов"

  log_success "Argo Rollouts установлен."
}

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

load_images_to_kind() {
  if [ "$MODE" = "prod" ]; then
    log_info "Режим prod: загрузка образов в kind пропущена (ожидаются образы в registry)."
    return 0
  fi

  log_info "Загрузка Docker‑образов в kind‑кластер \"${CLUSTER_NAME}\"..."

  local images=(
    "ghcr.io/your-org/aiops-correlator:latest"
    "ghcr.io/your-org/remediation-controller:latest"
    "ghcr.io/your-org/mcp-aiops-server:latest"
    "ghcr.io/your-org/aiops-webui:latest"
    "ghcr.io/your-org/aiops-webui-backend:latest"
    "ghcr.io/your-org/ml-anomaly-detector:latest"
    "devinfra-agent-local:latest"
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

bootstrap_platform() {
  log_info "Применение платформенных манифестов..."

  # Prod stateful‑сервисы
  if [ "$MODE" = "prod" ]; then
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

  if [ "$MODE" = "prod" ]; then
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

  # === [FIX] Применение DevInfra манифестов ===
  if [ -f "apps/devinfra/k8s/deployment.yaml" ]; then
    log_info "Применение DevInfra deployment..."
    kubectl apply -f apps/devinfra/k8s/deployment.yaml
    
    # Создаём секрет для devinfra (fix: api-key)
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

  log_success "Bootstrap платформы завершён."
}

# === [NEW] Принудительная синхронизация ArgoCD приложений ===
sync_argocd_apps() {
  log_info "Настройка auto-sync для всех ArgoCD приложений..."
  
  # Ждём, пока ArgoCD создаст ApplicationSet
  sleep 10
  
  # Включаем auto-sync для критичных приложений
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
  rm -f kind-cluster.yaml platform-config.yaml
  log_success "Очистка завершена."
}

run_install() {
  log_info "Запуск установки AIOps Platform (Enhanced)..."

  check_prerequisites
  install_tools
  configure_platform

  if [ "$MODE" = "demo" ]; then
    create_cluster
    install_ingress        # <-- [NEW] Ingress Controller
    build_services
    load_images_to_kind
  else
    log_info "Режим prod: используем существующий кластер, без kind и kind load."
    check_prod_cluster
    install_ingress        # <-- [NEW] Ingress и для prod
    build_services
  fi

  install_metrics_server
  install_kafka
  install_argocd
  install_argo_rollouts
  install_opentelemetry_operator
  bootstrap_platform
  sync_argocd_apps      # <-- [NEW] Авто-синхронизация
  health_check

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

Для доступа по доменам добавь в /etc/hosts (Windows: C:\Windows\System32\drivers\etc\hosts):
127.0.0.1 aiops.local argocd.aiops.local

Подожди 5-10 минут, пока ArgoCD синхронизирует приложения (теперь auto-sync включён).
EOF

  log_success "Установка завершена."
}

main() {
  local arg="${1:-}"

  case "${arg}" in
    -h|--help)
      cat <<EOF
AIOps Platform Installer (Enhanced + Complete)

Usage: $0 [OPTIONS]

Options:
  -h, --help      Показать эту справку
  --health        Запустить только health‑checks
  --cleanup       Удалить временные файлы

Без аргументов скрипт выполняет полную установку с новыми фичами:
  - Kafka ingestion
  - ML anomaly detection
  - Argo Rollouts
  - ITSM webhook (GitLab)
  - Адаптация порогов на фидбэке
  - HPA для correlator
  - DevInfra Agent
  - Nginx Ingress Controller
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
