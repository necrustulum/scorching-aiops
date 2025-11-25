#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/common.sh"

# Глобальные переменные (будут в окружении install.sh)
CLUSTER_NAME=""
DOMAIN=""
MODE=""
ADMIN_USER=""
ADMIN_EMAIL=""
GRAFANA_PASSWORD=""
NEO4J_PASSWORD=""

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

modes:
  current: ${MODE}
  observe_only:
    description: "Только наблюдение, без авто-ремедиации"
  suggest:
    description: "Только рекомендации; авто-ремедиация отключена"
  semi_auto:
    description: "Авто-ремедиация для low/medium риска, high только вручную"
  full_auto:
    description: "Авто-ремедиация для всех плейбуков (кроме помеченных manual_approval)"
EOF

  log_success "Конфигурация сохранена в platform-config.yaml."
}
