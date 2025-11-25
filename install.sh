#!/usr/bin/env bash
set -euo pipefail

# Корень репозитория (где лежит этот install.sh)
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Используем ROOT_DIR, чтобы не конфликтовать с SCRIPT_DIR внутри sourced-скриптов
source "${ROOT_DIR}/scripts/common.sh"
source "${ROOT_DIR}/scripts/setup-env.sh"
source "${ROOT_DIR}/scripts/build-images.sh"
source "${ROOT_DIR}/scripts/create-cluster.sh"
source "${ROOT_DIR}/scripts/deploy-platform.sh"

run_install() {
  log_info "Запуск установки AIOps Platform (Enhanced)..."

  check_prerequisites
  install_tools
  configure_platform

  if [ "${MODE}" = "demo" ]; then
    create_cluster
    install_ingress
    build_services
    load_images_to_kind
  else
    log_info "Режим prod: используем существующий кластер, без kind и kind load."
    check_prod_cluster
    install_ingress
    build_services
  fi

  install_metrics_server
  install_kafka
  install_argocd
  install_argo_rollouts
  install_opentelemetry_operator
  bootstrap_platform
  sync_argocd_apps
  health_check
  cleanup
  print_success_message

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
