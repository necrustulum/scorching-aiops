#!/usr/bin/env bash
# =============================================================================
# AIOps Platform - PROD Quick Start (WSL2)
# Kubernetes deployment script for Windows 11
# Based on 2026 Best Practices
# =============================================================================

set -euo pipefail
IFS=$'\n\t'

# Colors
readonly GREEN='\033[0;32m'
readonly BLUE='\033[0;34m'
readonly YELLOW='\033[1;33m'
readonly RED='\033[0;31m'
readonly NC='\033[0m'

# Configuration
readonly MODE="${1:-webui-only}"  # full, lite, webui-only
readonly SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly WEBUI_DIR="${SCRIPT_DIR}/apps/webui"
readonly LOG_FILE="${SCRIPT_DIR}/quick-start-prod.log"

# Error handling
error_exit() {
    echo -e "${RED}❌ ERROR: $1${NC}" >&2
    echo "$(date '+%Y-%m-%d %H:%M:%S') ERROR: $1" >> "${LOG_FILE}"
    exit 1
}

log_info() {
    echo -e "$1"
    echo "$(date '+%Y-%m-%d %H:%M:%S') INFO: $(echo "$1" | sed 's/\x1b\[[0-9;]*m//g')" >> "${LOG_FILE}"
}

# Validate mode
if [[ ! "${MODE}" =~ ^(full|lite|webui-only)$ ]]; then
    error_exit "Неизвестный режим: ${MODE}. Используйте: full, lite, или webui-only"
fi

# Header
echo -e "${BLUE}╔═══════════════════════════════════════════╗${NC}"
echo -e "${BLUE}║   🚀 AIOps Platform - PROD Quick Start   ║${NC}"
echo -e "${BLUE}║   Kubernetes on WSL2                     ║${NC}"
echo -e "${BLUE}╚═══════════════════════════════════════════╝${NC}"
echo ""
log_info "${BLUE}Starting PROD deployment (${MODE}) at $(date)${NC}"

# [1/5] Check kubectl
log_info "${BLUE}[1/5]${NC} Проверка зависимостей..."

if ! command -v kubectl &> /dev/null; then
    log_info "${YELLOW}Установка kubectl...${NC}"
    curl -LO "https://dl.k8s.io/release/$(curl -L -s https://dl.k8s.io/release/stable.txt)/bin/linux/amd64/kubectl" || error_exit "Не удалось скачать kubectl"
    chmod +x kubectl
    sudo mv kubectl /usr/local/bin/ || error_exit "Не удалось установить kubectl"
fi

log_info "${GREEN}✅ kubectl установлен: $(kubectl version --client --short 2>/dev/null || kubectl version --client)${NC}"
echo ""

# [2/5] Deploy based on mode
case "${MODE}" in
    "full")
        log_info "${BLUE}[2/5]${NC} Установка полной платформы (kind)..."
        log_info "${YELLOW}⏱️  Время: ~20 минут, RAM: 12-16 GB${NC}"

        if [[ ! -f "${SCRIPT_DIR}/install.sh" ]]; then
            error_exit "Файл install.sh не найден"
        fi

        chmod +x "${SCRIPT_DIR}/install.sh"
        "${SCRIPT_DIR}/install.sh" 2>&1 | tee -a "${LOG_FILE}" || error_exit "Установка завершилась с ошибкой"
        ;;

    "lite")
        log_info "${BLUE}[2/5]${NC} Установка облегченной версии (k3d)..."
        log_info "${YELLOW}⏱️  Время: ~10 минут, RAM: 4-8 GB${NC}"

        # Install k3d
        if ! command -v k3d &> /dev/null; then
            log_info "Установка k3d..."
            wget -q -O - https://raw.githubusercontent.com/k3d-io/k3d/main/install.sh | bash || error_exit "Не удалось установить k3d"
        fi

        # Create cluster
        log_info "Создание k3d кластера..."
        k3d cluster create aiops-platform \
          --agents 1 \
          --port "3000:30000@loadbalancer" \
          --port "8000:30001@loadbalancer" \
          --k3s-arg "--disable=traefik@server:0" 2>&1 | tee -a "${LOG_FILE}" || error_exit "Не удалось создать кластер"

        # Deploy WebUI
        log_info "Установка WebUI..."
        kubectl create namespace aiops-system --dry-run=client -o yaml | kubectl apply -f - || true
        kubectl apply -f apps/webui/k8s/deployment.yaml 2>&1 | tee -a "${LOG_FILE}" || error_exit "Не удалось установить WebUI"

        log_info "Ожидание готовности подов..."
        kubectl wait --for=condition=ready pod -l app=webui-frontend -n aiops-system --timeout=300s || log_info "${YELLOW}⚠️  Frontend pod не готов${NC}"
        kubectl wait --for=condition=ready pod -l app=webui-backend -n aiops-system --timeout=300s || log_info "${YELLOW}⚠️  Backend pod не готов${NC}"
        ;;

    "webui-only")
        log_info "${BLUE}[2/5]${NC} Установка только WebUI (Docker Compose)..."
        log_info "${YELLOW}⏱️  Время: ~5 минут, RAM: 2-4 GB${NC}"

        if [[ ! -d "${WEBUI_DIR}" ]]; then
            error_exit "Directory apps/webui/ не найден"
        fi

        cd "${WEBUI_DIR}" || error_exit "Не удалось перейти в ${WEBUI_DIR}"

        if [[ ! -f aiops-stack.sh ]]; then
            error_exit "Файл aiops-stack.sh не найден"
        fi

        chmod +x aiops-stack.sh
        ENV_MODE=prod ./aiops-stack.sh init 2>&1 | tee -a "${LOG_FILE}" || error_exit "Инициализация завершилась с ошибкой"

        cd "${SCRIPT_DIR}" || exit 1
        ;;
esac

# [3/5] Health check
log_info ""
log_info "${BLUE}[3/5]${NC} Проверка работоспособности..."
sleep 10

check_endpoint() {
    local name="$1"
    local url="$2"

    if curl -sf "${url}" > /dev/null 2>&1; then
        log_info "${GREEN}✅ ${name} работает${NC}"
        return 0
    else
        log_info "${YELLOW}⚠️  ${name} не отвечает${NC}"
        return 1
    fi
}

if [[ "${MODE}" == "webui-only" ]]; then
    check_endpoint "Backend API" "http://localhost:8000/api/health" || true
    check_endpoint "Frontend UI" "http://localhost:3003" || true
else
    log_info "Проверка Kubernetes подов..."
    kubectl get pods -n aiops-system 2>&1 | tee -a "${LOG_FILE}" || log_info "${YELLOW}⚠️  Не удалось получить статус подов${NC}"
fi

# [4/5] Port forwarding для K8s
if [[ "${MODE}" != "webui-only" ]]; then
    log_info ""
    log_info "${BLUE}[4/5]${NC} Настройка port-forward..."

    # Kill existing port-forwards
    pkill -f "kubectl port-forward" 2>/dev/null || true
    sleep 2

    nohup kubectl port-forward -n aiops-system svc/webui-frontend 3000:3000 >> "${LOG_FILE}" 2>&1 &
    nohup kubectl port-forward -n aiops-system svc/webui-backend 8000:8000 >> "${LOG_FILE}" 2>&1 &

    sleep 5
    log_info "${GREEN}✅ Port-forward настроен${NC}"
fi

# [5/5] Success
log_info ""
log_info "${BLUE}[5/5]${NC} Готово! 🎉"
echo ""
echo -e "${GREEN}╔═══════════════════════════════════════════╗${NC}"
echo -e "${GREEN}║       ✅ Платформа успешно запущена!     ║${NC}"
echo -e "${GREEN}╚═══════════════════════════════════════════╝${NC}"
echo ""
echo "🌐 URL для доступа:"
echo ""
if [[ "${MODE}" == "webui-only" ]]; then
    echo "  Frontend:  http://localhost:3003"
else
    echo "  Frontend:  http://localhost:3000"
fi
echo "  Backend:   http://localhost:8000"
echo "  API Docs:  http://localhost:8000/docs"
echo ""

if [[ "${MODE}" == "full" ]]; then
    echo "  Grafana:   http://localhost:3001"
    echo "  Argo CD:   https://localhost:8080"
    echo ""
fi

echo "📊 Проверить статус:"
if [[ "${MODE}" != "webui-only" ]]; then
    echo "  kubectl get pods -n aiops-system"
    echo "  kubectl get svc -n aiops-system"
else
    echo "  cd ${WEBUI_DIR} && ./aiops-stack.sh status"
fi
echo ""
echo "🔍 Полная диагностика:"
echo "  cd ${WEBUI_DIR} && ./aiops-doctor.sh"
echo ""
if [[ "${MODE}" == "webui-only" ]]; then
    echo -e "${YELLOW}💡 Tip: Открой http://localhost:3003 в браузере${NC}"
else
    echo -e "${YELLOW}💡 Tip: Открой http://localhost:3000 в браузере${NC}"
fi
echo ""
echo "📝 Полный лог: ${LOG_FILE}"
