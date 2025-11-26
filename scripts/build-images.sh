#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

source "${SCRIPT_DIR}/common.sh"

# Можно переопределить реестр и имя кластера через переменные окружения
IMAGE_REGISTRY="${IMAGE_REGISTRY:-ghcr.io/your-org}"
KIND_CLUSTER_NAME="${KIND_CLUSTER_NAME:-aiops-platform}"

build_services() {
  log_info "Сборка всех сервисов (Docker‑образы)..."

  # --- AIOps correlator ---
  log_info "Сборка AIOps correlator (Go + Kafka)..."
  pushd "${ROOT_DIR}/services/aiops-correlator" >/dev/null
  if [ ! -f "go.mod" ]; then
    log_error "services/aiops-correlator/go.mod не найден — проверь репозиторий."
    exit 1
  fi
  go mod download
  CGO_ENABLED=0 GOOS=linux go build -o aiops-correlator main.go
  docker build -t "${IMAGE_REGISTRY}/aiops-correlator:latest" .
  popd >/dev/null

  # --- remediation-controller ---
  log_info "Сборка remediation-controller (Go + Argo Rollouts)..."
  pushd "${ROOT_DIR}/services/remediation-controller" >/dev/null
  if [ ! -f "go.mod" ]; then
    log_error "services/remediation-controller/go.mod не найден."
    exit 1
  fi
  go mod download
  CGO_ENABLED=0 GOOS=linux go build -o remediation-controller main.go
  docker build -t "${IMAGE_REGISTRY}/remediation-controller:latest" .
  popd >/dev/null

  # --- ML anomaly detector ---
  if [ -d "${ROOT_DIR}/services/ml-anomaly-detector" ]; then
    log_info "Сборка ML anomaly detector..."
    pushd "${ROOT_DIR}/services/ml-anomaly-detector" >/dev/null
    docker build -t "${IMAGE_REGISTRY}/ml-anomaly-detector:latest" .
    popd >/dev/null
  else
    log_warn "services/ml-anomaly-detector не найден — пропускаем."
  fi

  # --- eBPF metrics bridge ---
  if [ -d "${ROOT_DIR}/services/ebpf-metrics-bridge" ]; then
    log_info "Сборка eBPF metrics bridge..."
    pushd "${ROOT_DIR}/services/ebpf-metrics-bridge" >/dev/null
    if [ ! -f "go.mod" ]; then
      log_error "services/ebpf-metrics-bridge/go.mod не найден — проверь репозиторий."
      exit 1
    fi
    go mod download
    CGO_ENABLED=0 GOOS=linux go build -o ebpf-metrics-bridge main.go
    docker build -t "${IMAGE_REGISTRY}/ebpf-metrics-bridge:latest" .
    popd >/dev/null
  else
    log_warn "services/ebpf-metrics-bridge не найден — пропускаем."
  fi

  # --- MCP AIOps server ---
  if [ -d "${ROOT_DIR}/services/mcp-aiops-server" ]; then
    log_info "Сборка MCP AIOps server..."
    pushd "${ROOT_DIR}/services/mcp-aiops-server" >/dev/null
    if [ -f "requirements.txt" ]; then
      pip3 install -r requirements.txt || true
    fi
    docker build -t "${IMAGE_REGISTRY}/mcp-aiops-server:latest" .
    popd >/dev/null
  else
    log_warn "services/mcp-aiops-server не найден — пропускаем."
  fi

  # --- DevInfra Agent ---
  if [ -d "${ROOT_DIR}/services/devinfra_agent" ]; then
    log_info "Сборка DevInfra Agent..."
    pushd "${ROOT_DIR}/services/devinfra_agent" >/dev/null
    docker build -t "devinfra-agent-local:latest" .
    popd >/dev/null
  else
    log_warn "services/devinfra_agent не найден — пропускаем сборку devinfra."
  fi

  # --- Web UI backend ---
  log_info "Сборка Web UI backend..."
  pushd "${ROOT_DIR}/apps/webui/backend" >/dev/null
  if [ -f "Dockerfile" ]; then
    docker build -t "${IMAGE_REGISTRY}/aiops-webui-backend:latest" .
  else
    log_warn "apps/webui/backend/Dockerfile не найден — backend не будет собран."
  fi
  popd >/dev/null

  # --- Web UI frontend ---
  log_info "Сборка Web UI (frontend)..."
  pushd "${ROOT_DIR}/apps/webui/frontend" >/dev/null
  if [ -f "package.json" ]; then
    npm ci
    npm run build
    docker build -t "${IMAGE_REGISTRY}/aiops-webui:latest" .
  else
    log_warn "apps/webui/frontend/package.json не найден — фронт не будет собран."
  fi
  popd >/dev/null

  # --- AIOps orchestrator (LangGraph) ---
  if [ -d "${ROOT_DIR}/services/aiops-orchestrator" ]; then
    log_info "Сборка AIOps orchestrator (LangGraph)..."
    pushd "${ROOT_DIR}/services/aiops-orchestrator" >/dev/null
    docker build -t "${IMAGE_REGISTRY}/aiops-orchestrator:latest" .
    popd >/dev/null
  else
    log_warn "services/aiops-orchestrator не найден — пропускаем."
  fi

  # --- Alert suppression service ---
  if [ -d "${ROOT_DIR}/services/alert-suppression-service" ]; then
    log_info "Сборка alert-suppression-service..."
    pushd "${ROOT_DIR}/services/alert-suppression-service" >/dev/null
    docker build -t "${IMAGE_REGISTRY}/alert-suppression-service:latest" .
    popd >/dev/null
  else
    log_warn "services/alert-suppression-service не найден — пропускаем."
  fi

  # --- Model maintenance service ---
  if [ -d "${ROOT_DIR}/services/model-maintenance-service" ]; then
    log_info "Сборка model-maintenance-service..."
    pushd "${ROOT_DIR}/services/model-maintenance-service" >/dev/null
    docker build -t "${IMAGE_REGISTRY}/model-maintenance-service:latest" .
    popd >/dev/null
  else
    log_warn "services/model-maintenance-service не найден — пропускаем."
  fi

  log_success "Все сервисы успешно собраны."
}

load_images_to_kind() {
  # вызывается из install.sh только в demo-режиме
  if ! command -v kind >/dev/null 2>&1; then
    log_warn "kind не найден, пропускаем загрузку образов в кластер."
    return 0
  fi

  log_info "Загрузка образов в kind-кластер \"${KIND_CLUSTER_NAME}\"..."

  local images=(
    "${IMAGE_REGISTRY}/aiops-correlator:latest"
    "${IMAGE_REGISTRY}/remediation-controller:latest"
    "${IMAGE_REGISTRY}/ml-anomaly-detector:latest"
    "${IMAGE_REGISTRY}/ebpf-metrics-bridge:latest"
    "${IMAGE_REGISTRY}/mcp-aiops-server:latest"
    "devinfra-agent-local:latest"
    "${IMAGE_REGISTRY}/aiops-webui-backend:latest"
    "${IMAGE_REGISTRY}/aiops-webui:latest"
    "${IMAGE_REGISTRY}/aiops-orchestrator:latest"
    "${IMAGE_REGISTRY}/alert-suppression-service:latest"
    "${IMAGE_REGISTRY}/model-maintenance-service:latest"
  )

  for img in "${images[@]}"; do
    log_info "kind load docker-image ${img} --name ${KIND_CLUSTER_NAME}"
    kind load docker-image "${img}" --name "${KIND_CLUSTER_NAME}" || \
      log_warn "Не удалось загрузить образ ${img} в kind-кластер ${KIND_CLUSTER_NAME}"
  done

  log_success "Образы загружены в kind-кластер (насколько это было возможно)."
}
