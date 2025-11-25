#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/common.sh"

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

  # eBPF metrics bridge
  log_info "Сборка eBPF metrics bridge..."
  cd services/ebpf-metrics-bridge
  if [ ! -f "go.mod" ]; then
    log_error "services/ebpf-metrics-bridge/go.mod не найден — проверь репозиторий."
    exit 1
  fi
  go mod download
  CGO_ENABLED=0 GOOS=linux go build -o ebpf-metrics-bridge main.go
  docker build -t ghcr.io/your-org/ebpf-metrics-bridge:latest .
  cd ../..

  # MCP AIOps server
  log_info "Сборка MCP AIOps server..."
  cd services/mcp-aiops-server
  if [ -f "requirements.txt" ]; then
    pip3 install -r requirements.txt || true
  fi
  docker build -t ghcr.io/your-org/mcp-aiops-server:latest .
  cd ../..

  # DevInfra Agent
  log_info "Сборка DevInfra Agent..."
  if [ -d "services/devinfra_agent" ]; then
    cd services/devinfra_agent
    docker build -t devinfra-agent-local:latest .
    cd ../..
  else
    log_warn "services/devinfra_agent не найден — пропускаем сборку devinfra."
  fi

  # Web UI backend
  log_info "Сборка Web UI backend..."
  cd apps/webui/backend
  if [ -f "Dockerfile" ]; then
    docker build -t ghcr.io/your-org/aiops-webui-backend:latest .
  else
    log_warn "apps/webui/backend/Dockerfile не найден — backend не будет собран."
  fi
  cd ../../..

  # Web UI frontend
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
