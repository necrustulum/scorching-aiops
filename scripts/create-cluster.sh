#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/common.sh"

# MODE, CLUSTER_NAME, DOMAIN приходят из configure_platform (setup-env.sh)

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
  if [ "${MODE}" = "prod" ]; then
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

  kubectl create namespace kafka --dry-run=client -o yaml | kubectl apply -f -

  if kubectl get deployment -n kafka strimzi-cluster-operator >/dev/null 2>&1; then
    log_info "Strimzi Kafka Operator уже установлен — пропускаем."
  else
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

  # Kafka‑кластер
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
  if [ "${MODE}" = "prod" ]; then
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
    "ghcr.io/your-org/ebpf-metrics-bridge:latest"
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
