#!/usr/bin/env bash
# =============================================================================
# AIOps WebUI - DEV Quick Start (Lightweight)
# Для слабых Linux ноутбуков (4-8 GB RAM)
# Based on 2026 Bash Best Practices
# =============================================================================

set -euo pipefail
IFS=$'\n\t'

# Colors
readonly GREEN='\033[0;32m'
readonly BLUE='\033[0;34m'
readonly YELLOW='\033[1;33m'
readonly RED='\033[0;31m'
readonly NC='\033[0m'

# Paths
readonly SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly WEBUI_DIR="${SCRIPT_DIR}/apps/webui"
readonly LOG_FILE="${SCRIPT_DIR}/quick-start-dev.log"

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

# Header
echo -e "${BLUE}╔═══════════════════════════════════════════╗${NC}"
echo -e "${BLUE}║   🚀 AIOps WebUI - DEV Quick Start       ║${NC}"
echo -e "${BLUE}║   Lightweight для слабых ноутбуков       ║${NC}"
echo -e "${BLUE}╚═══════════════════════════════════════════╝${NC}"
echo ""
log_info "${BLUE}Starting DEV deployment at $(date)${NC}"

# [1/6] Check directory structure
log_info "${BLUE}[1/6]${NC} Проверка структуры проекта..."

if [[ ! -d "${WEBUI_DIR}" ]]; then
    error_exit "Directory apps/webui/ не найден. Запустите скрипт из корня репозитория."
fi

if [[ ! -f "${WEBUI_DIR}/aiops-stack.sh" ]]; then
    error_exit "Файл apps/webui/aiops-stack.sh не найден."
fi

log_info "${GREEN}✅ Структура проекта корректна${NC}"
echo ""

# [2/6] Check dependencies
log_info "${BLUE}[2/6]${NC} Проверка зависимостей..."

declare -a missing_deps=()

for cmd in podman podman-compose jq curl; do
    if ! command -v "${cmd}" &> /dev/null; then
        missing_deps+=("${cmd}")
    fi
done

if [[ ${#missing_deps[@]} -gt 0 ]]; then
    log_info "${YELLOW}⚠️  Не установлены: ${missing_deps[*]}${NC}"
    log_info "${YELLOW}Попытка автоматической установки...${NC}"

    if command -v dnf &> /dev/null; then
        sudo dnf install -y "${missing_deps[@]}" || error_exit "Не удалось установить зависимости через dnf"
    elif command -v apt &> /dev/null; then
        sudo apt update && sudo apt install -y "${missing_deps[@]}" || error_exit "Не удалось установить зависимости через apt"
    elif command -v pacman &> /dev/null; then
        sudo pacman -Sy --noconfirm "${missing_deps[@]}" || error_exit "Не удалось установить зависимости через pacman"
    else
        error_exit "Неизвестный пакетный менеджер. Установите вручную: ${missing_deps[*]}"
    fi

    log_info "${GREEN}✅ Зависимости установлены${NC}"
else
    log_info "${GREEN}✅ Все зависимости уже установлены${NC}"
fi
echo ""

# [3/6] Initialize stack
log_info "${BLUE}[3/6]${NC} Инициализация AIOps stack..."

cd "${WEBUI_DIR}" || error_exit "Не удалось перейти в ${WEBUI_DIR}"

# Make scripts executable
chmod +x aiops-stack.sh || error_exit "Не удалось сделать aiops-stack.sh исполняемым"

if [[ -f aiops-doctor.sh ]]; then
    chmod +x aiops-doctor.sh
fi

# Run initialization
log_info "${YELLOW}⏱️  Это займет 2-3 минуты...${NC}"

if ! ./aiops-stack.sh init 2>&1 | tee -a "${LOG_FILE}"; then
    error_exit "Инициализация stack завершилась с ошибкой. Проверьте ${LOG_FILE}"
fi

log_info "${GREEN}✅ Stack инициализирован${NC}"
echo ""

# [4/6] Wait for services
log_info "${BLUE}[4/6]${NC} Ожидание готовности сервисов..."

sleep 15

# [5/6] Health checks
log_info "${BLUE}[5/6]${NC} Проверка работоспособности..."

health_check() {
    local name="$1"
    local url="$2"
    local max_retries=5
    local retry=0

    while [[ ${retry} -lt ${max_retries} ]]; do
        if curl -sf "${url}" > /dev/null 2>&1; then
            log_info "${GREEN}✅ ${name} работает${NC}"
            return 0
        fi
        retry=$((retry + 1))
        sleep 2
    done

    log_info "${YELLOW}⚠️  ${name} не отвечает${NC}"
    return 1
}

declare -i healthy_count=0
declare -i total_checks=4

health_check "Backend API" "http://localhost:8000/api/health" && ((healthy_count++)) || true
health_check "Frontend UI" "http://localhost:3003" && ((healthy_count++)) || true
health_check "Neo4j" "http://localhost:7474" && ((healthy_count++)) || true
health_check "ClickHouse" "http://localhost:8123" && ((healthy_count++)) || true

echo ""

if [[ ${healthy_count} -eq ${total_checks} ]]; then
    log_info "${GREEN}✅ Все сервисы работают (${healthy_count}/${total_checks})${NC}"
elif [[ ${healthy_count} -ge 2 ]]; then
    log_info "${YELLOW}⚠️  Частичный успех (${healthy_count}/${total_checks}) - основные сервисы работают${NC}"
else
    log_info "${RED}❌ Критическая ошибка (${healthy_count}/${total_checks}) - большинство сервисов не запущены${NC}"
    log_info "${YELLOW}Попробуйте:${NC}"
    log_info "  cd ${WEBUI_DIR} && ./aiops-stack.sh logs backend"
    log_info "  cd ${WEBUI_DIR} && ./aiops-doctor.sh"
    exit 1
fi

# [6/6] Success
echo ""
log_info "${BLUE}[6/6]${NC} Готово! 🎉"
echo ""
echo -e "${GREEN}╔═══════════════════════════════════════════╗${NC}"
echo -e "${GREEN}║       ✅ WebUI успешно запущен!          ║${NC}"
echo -e "${GREEN}╚═══════════════════════════════════════════╝${NC}"
echo ""
echo "🌐 URL для доступа:"
echo ""
echo "  Frontend:  http://localhost:3003"
echo "  Backend:   http://localhost:8000"
echo "  API Docs:  http://localhost:8000/docs"
echo "  Neo4j:     http://localhost:7474 (neo4j/password)"
echo ""
echo "📊 Проверить статус:"
echo "  cd ${WEBUI_DIR} && ./aiops-stack.sh status"
echo ""
echo "🔍 Полная диагностика:"
echo "  cd ${WEBUI_DIR} && ./aiops-doctor.sh"
echo ""
echo "📁 Логи:"
echo "  cd ${WEBUI_DIR} && ./aiops-stack.sh logs backend"
echo "  cd ${WEBUI_DIR} && ./aiops-stack.sh logs frontend"
echo ""
echo "🛑 Остановка:"
echo "  cd ${WEBUI_DIR} && ./aiops-stack.sh stop"
echo ""
echo -e "${YELLOW}💡 Tip: Открой http://localhost:3003 в браузере${NC}"
echo ""
echo "📝 Полный лог: ${LOG_FILE}"
