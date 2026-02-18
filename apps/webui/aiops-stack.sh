#!/bin/bash
# ============================================
# AIOps Stack Manager V3.0
# Production-Ready: Dev/Prod modes
# Author: Alexey (VKR Project)
# ============================================

set -euo pipefail

# ============================================
# CONFIGURATION
# ============================================
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOG_DIR="${SCRIPT_DIR}/logs"
LOG_FILE="${LOG_DIR}/aiops-stack-$(date +%Y%m%d-%H%M%S).log"
VERSION="3.0.0"

# Environment mode
ENV_MODE="${ENV_MODE:-dev}"

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
MAGENTA='\033[0;35m'
NC='\033[0m'

# ============================================
# LOGGING
# ============================================
mkdir -p "$LOG_DIR"

log() {
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*" | tee -a "$LOG_FILE"
}

print_header() {
    echo -e "${BLUE}========================================${NC}"
    echo -e "${BLUE}$1${NC}"
    echo -e "${BLUE}========================================${NC}"
}

print_success() { echo -e "${GREEN}✅ $1${NC}" | tee -a "$LOG_FILE"; }
print_error() { echo -e "${RED}❌ $1${NC}" | tee -a "$LOG_FILE"; }
print_warning() { echo -e "${YELLOW}⚠️  $1${NC}" | tee -a "$LOG_FILE"; }
print_info() { echo -e "${CYAN}ℹ️  $1${NC}" | tee -a "$LOG_FILE"; }

# ============================================
# ENVIRONMENT
# ============================================
get_compose_file() {
    if [ "$ENV_MODE" = "prod" ]; then
        echo "docker-compose.prod.yml"
    else
        echo "docker-compose.dev.yml"
    fi
}

get_env_label() {
    if [ "$ENV_MODE" = "prod" ]; then
        echo -e "${MAGENTA}[PRODUCTION]${NC}"
    else
        echo -e "${CYAN}[DEVELOPMENT]${NC}"
    fi
}

# ✅ Исправлено: Раздельные функции для deps и app контейнеров
get_deps_container_name() {
    local service=$1  # neo4j или clickhouse
    echo "aiops-${service}-dev"  # Всегда dev, так как docker-compose.deps.yml захардкожен
}

get_app_container_name() {
    local service=$1  # backend или frontend
    if [ "$ENV_MODE" = "prod" ]; then
        echo "aiops-${service}-prod"
    else
        echo "aiops-${service}-dev"
    fi
}

# Обратная совместимость
get_container_name() {
    local service=$1
    case "$service" in
        neo4j|clickhouse) get_deps_container_name "$service" ;;
        backend|frontend) get_app_container_name "$service" ;;
        *) echo "aiops-${service}-dev" ;;  # fallback
    esac
}

# ============================================
# PREREQUISITES
# ============================================
check_prerequisites() {
    print_header "Prerequisites $(get_env_label)"

    for cmd in podman podman-compose jq curl; do
        if ! command -v "$cmd" &> /dev/null; then
            print_error "$cmd не установлен!"
            exit 1
        fi
    done

    if ! podman network exists aiops-network 2>/dev/null; then
        print_info "Создание сети aiops-network..."
        podman network create aiops-network
    fi

    print_success "Prerequisites готовы"
}

# ============================================
# CLICKHOUSE FIX
# ============================================
fix_clickhouse() {
    print_header "ClickHouse Initialization"

    # Check if all required tables exist
    local required_tables=("incidents" "evaluation_runs" "metrics" "audit_logs" "agent_audit")
    local missing_tables=()
    
    local CH_CONTAINER=$(get_deps_container_name "clickhouse")  # ✅ Всегда dev

    for table in "${required_tables[@]}"; do
        if ! podman exec "$CH_CONTAINER" clickhouse-client \
            --query "EXISTS TABLE otel.$table" 2>/dev/null | grep -q "1"; then
            missing_tables+=("$table")
        fi
    done

    if [ ${#missing_tables[@]} -eq 0 ]; then
        print_success "Все таблицы существуют"
        return 0
    fi

    print_warning "Отсутствуют таблицы: ${missing_tables[*]}"
    print_info "Применение init скриптов..."

    for script in "$SCRIPT_DIR"/clickhouse-init/*.sql; do
        if [ -f "$script" ]; then
            script_name=$(basename "$script")
            log "📝 Применение $script_name..."
            if podman exec -i "$CH_CONTAINER" clickhouse-client --multiquery < "$script"; then
                print_success "$script_name применен"
            else
                print_error "Ошибка $script_name"
                return 1
            fi
        fi
    done

    # Verify
    print_info "Проверка таблиц..."
    for table in "${required_tables[@]}"; do
        if podman exec "$CH_CONTAINER" clickhouse-client \
            --query "EXISTS TABLE otel.$table" 2>/dev/null | grep -q "1"; then
            print_success "✓ $table"
        else
            print_warning "✗ $table"
        fi
    done
}

# ============================================
# CONTAINER MANAGEMENT
# ============================================
wait_for_healthy() {
    local container=$1
    local timeout=${2:-60}
    local elapsed=0

    log "⏳ Ожидание $container..."

    while [ $elapsed -lt $timeout ]; do
        # Healthcheck
        if podman inspect "$container" --format='{{.State.Health.Status}}' 2>/dev/null | grep -q "healthy"; then
            # ✅ НОВОЕ: Дополнительная проверка для Neo4j
            if [[ "$container" == *"neo4j"* ]]; then
                if podman exec "$container" cypher-shell -u neo4j -p password "RETURN 1" > /dev/null 2>&1; then
                    print_success "$container готов (bolt:// OK)"
                    return 0
                else
                    log "Neo4j healthcheck OK, но bolt:// ещё не готов..."
                fi
            else
                print_success "$container готов"
                return 0
            fi
        fi

        if podman ps --filter "name=$container" --filter "status=running" --format '{{.Names}}' 2>/dev/null | grep -q "$container"; then
            if ! podman inspect "$container" --format='{{.State.Health}}' 2>/dev/null | grep -q "Status"; then
                print_success "$container запущен"
                return 0
            fi
        fi

        sleep 2
        elapsed=$((elapsed + 2))
    done

    print_error "$container timeout"
    return 1
}

start_deps() {
    print_header "Запуск зависимостей $(get_env_label)"

    cd "$SCRIPT_DIR"
    podman-compose -f docker-compose.deps.yml up -d

    local NEO4J_CONTAINER=$(get_deps_container_name "neo4j")
    local CH_CONTAINER=$(get_deps_container_name "clickhouse")

    wait_for_healthy "$NEO4J_CONTAINER" 60
    wait_for_healthy "$CH_CONTAINER" 60

    sleep 5
    fix_clickhouse

    print_success "Зависимости запущены"
}

start_webui() {
    print_header "Запуск WebUI $(get_env_label)"

    cd "$SCRIPT_DIR"
    podman-compose -f "$(get_compose_file)" up -d

    log "⏳ Ожидание (20 сек)..."
    sleep 20

    for service in backend frontend; do
        container=$(get_app_container_name "$service")  # ✅ Зависит от ENV_MODE
        if podman ps --filter "name=$container" --filter "status=running" --format '{{.Names}}' | grep -q "$container"; then
            print_success "$container запущен"
        else
            print_error "$container не запущен!"
            return 1
        fi
    done

    # Healthcheck warning: `HEALTHCHECK is not supported for OCI image format` — это нормально для Podman, просто warning.
}

stop_all() {
    print_header "Остановка $(get_env_label)"

    cd "$SCRIPT_DIR"
    podman-compose -f "$(get_compose_file)" down >/dev/null 2>&1 || true
    podman-compose -f docker-compose.deps.yml down >/dev/null 2>&1 || true

    print_success "Остановлено"
}

# ============================================
# COMMANDS
# ============================================
seed_production_data() {
    if [ "$ENV_MODE" != "prod" ]; then
        return 0
    fi

    print_header "Seed Production Data"

    # ✅ Deps всегда dev
    local CH_CONTAINER=$(get_deps_container_name "clickhouse")
    local NEO4J_CONTAINER=$(get_deps_container_name "neo4j")

    # ClickHouse: test incidents
    print_info "Создание тестовых инцидентов в ClickHouse..."
    
    # ✅ Исправлено: используем echo с явными переносами строк
    local SQL="INSERT INTO otel.incidents (incident_id, timestamp, severity, status, type, description, affected_service, namespace, tenant_id, confidence, resolved_at) VALUES"
    SQL+=" ('inc-prod-001', now64(3) - INTERVAL 30 MINUTE, 'high', 'new', 'pod_crashloop', 'Frontend pod crashloop detected', 'frontend', 'apps', 'production', 0.92, NULL),"
    SQL+=" ('inc-prod-002', now64(3) - INTERVAL 1 HOUR, 'medium', 'investigating', 'high_latency', 'API latency spike > 2s', 'api', 'default', 'production', 0.85, NULL);"
    
    if ! echo "$SQL" | podman exec -i "$CH_CONTAINER" clickhouse-client --multiquery; then
        print_error "Не удалось создать инциденты в ClickHouse"
        return 1
    fi
    print_success "Инциденты созданы"

    # Neo4j: RCA graph
    print_info "Создание RCA графа в Neo4j..."
    
    if ! podman exec -i "$NEO4J_CONTAINER" cypher-shell -u neo4j -p password <<'CYPHER_EOF'
CREATE (rca1:RCAFinding {
  id: 'inc-prod-001',
  type: 'pod_crashloop',
  confidence: 0.92,
  timestamp: datetime(),
  description: 'Frontend pod crashloop detected',
  severity: 'high',
  status: 'new',
  tenant: 'production',
  namespace: 'apps'
});

CREATE (rca2:RCAFinding {
  id: 'inc-prod-002',
  type: 'high_latency',
  confidence: 0.85,
  timestamp: datetime(),
  description: 'API latency spike > 2s',
  severity: 'medium',
  status: 'investigating',
  tenant: 'production'
});

CREATE (pod:Pod {name: 'frontend-xyz', namespace: 'apps'});
MATCH (rca:RCAFinding {id: 'inc-prod-001'}), (p:Pod {name: 'frontend-xyz'})
CREATE (rca)-[:AFFECTS]->(p);
CYPHER_EOF
    then
        print_error "Не удалось создать граф в Neo4j"
        return 1
    fi
    print_success "RCA граф создан"

    print_success "Seed данные созданы"
}

cmd_init() {
    print_header "Инициализация $(get_env_label)"

    check_prerequisites
    stop_all 2>/dev/null || true

    print_header "Сборка образов"
    podman-compose -f "$(get_compose_file)" build

    start_deps
    start_webui

    # ✅ НОВОЕ: Seed данных для прода
    seed_production_data

    print_success "Готово!"
    cmd_status
}

cmd_start() {
    print_header "Запуск $(get_env_label)"
    check_prerequisites
    start_deps
    start_webui
    cmd_status
}

cmd_stop() {
    stop_all
}

cmd_restart() {
    cmd_stop
    sleep 2
    cmd_start
}

cmd_status() {
    print_header "Статус $(get_env_label)"

    echo "📊 Контейнеры:"
    podman ps --filter "name=aiops" --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"

    echo ""
    echo "🌐 URL:"
    echo "  Frontend:   http://localhost:3003"
    echo "  Backend:    http://localhost:8000"
    echo "  Swagger:    http://localhost:8000/docs"
    echo "  Neo4j:      http://localhost:7474"
    echo "  ClickHouse: http://localhost:8123"
    echo ""
    echo "📁 Лог: $LOG_FILE"
    echo "🔧 Режим: $ENV_MODE"
}

cmd_logs() {
    local service=$1

    if [ -z "$service" ]; then
        podman-compose -f "$(get_compose_file)" logs -f
    else
        case $service in
            backend|frontend)
                podman logs -f "$(get_app_container_name "$service")"
                ;;
            neo4j|clickhouse)
                podman logs -f "$(get_deps_container_name "$service")"
                ;;
            *)
                print_error "Неизвестный сервис: $service"
                exit 1
                ;;
        esac
    fi
}

cmd_rebuild() {
    local service=$1
    cd "$SCRIPT_DIR"

    if [ -z "$service" ]; then
        print_header "Пересборка всех"
        podman-compose -f "$(get_compose_file)" build
    else
        print_header "Пересборка: $service"
        podman-compose -f "$(get_compose_file)" build "$service"
    fi

    print_success "Готово. Перезапустите: ./aiops-stack.sh restart"
}

cmd_clean() {
    print_header "Очистка"

    read -p "Удалить ВСЕ данные? (y/N): " -n 1 -r
    echo

    if [[ ! $REPLY =~ ^[Yy]$ ]]; then
        print_warning "Отменено"
        exit 0
    fi

    podman stop $(podman ps -q --filter "name=aiops") 2>/dev/null || true
    podman rm -f $(podman ps -aq --filter "name=aiops") 2>/dev/null || true
    podman pod rm -f $(podman pod ps -q) 2>/dev/null || true
    podman volume rm webui_neo4j_data webui_clickhouse_data webui_neo4j_logs webui_clickhouse_logs 2>/dev/null || true

    print_success "Очищено"
}

cmd_health() {
    print_header "Health Check $(get_env_label)"

    local failed=0

    # Backend (расширенная проверка)
    if response=$(curl -sf http://localhost:8000/api/health 2>&1); then
        status=$(echo "$response" | jq -r '.status' 2>/dev/null || echo "unknown")
        if [ "$status" = "healthy" ]; then
            print_success "Backend: healthy"
            
            # ✅ НОВОЕ: Проверка критичных эндпоинтов
            if curl -sf http://localhost:8000/api/settings > /dev/null 2>&1; then
                print_success "  ↳ /api/settings OK"
            else
                print_warning "  ↳ /api/settings отсутствует!"
                failed=1
            fi

            if curl -sf http://localhost:8000/api/devinfra/git > /dev/null 2>&1; then
                print_success "  ↳ /api/devinfra/git OK"
            else
                print_warning "  ↳ /api/devinfra/git отсутствует!"
                failed=1
            fi
        else
            print_warning "Backend: $status"
        fi
    else
        print_error "Backend не отвечает"
        failed=1
    fi

    # Neo4j (всегда dev)
    local NEO4J_CONTAINER=$(get_deps_container_name "neo4j")
    if podman exec "$NEO4J_CONTAINER" cypher-shell -u neo4j -p password "RETURN 1" > /dev/null 2>&1; then
        print_success "Neo4j доступен"
    else
        print_error "Neo4j недоступен"
        failed=1
    fi

    # ClickHouse (всегда dev)
    local CH_CONTAINER=$(get_deps_container_name "clickhouse")
    if podman exec "$CH_CONTAINER" clickhouse-client --query "SELECT 1" > /dev/null 2>&1; then
        print_success "ClickHouse доступен"
    else
        print_error "ClickHouse недоступен"
        failed=1
    fi

    # Frontend
    if curl -sf http://localhost:3003 > /dev/null 2>&1; then
        print_success "Frontend доступен"
    else
        print_error "Frontend недоступен"
        failed=1
    fi

    if [ $failed -eq 0 ]; then
        print_success "Все сервисы работают!"
        
        # ✅ Проверка данных
        print_info "Проверка данных..."
        incident_count=$(curl -sf http://localhost:8000/api/incidents?limit=1 | jq -r '.total' 2>/dev/null || echo "0")
        if [ "$incident_count" -gt 0 ]; then
            print_success "Найдено инцидентов: $incident_count"
        else
            print_warning "Инциденты не найдены! Запустите seed: ./aiops-stack.sh seed"
        fi
    fi

    return $failed
}

cmd_backup() {
    print_header "Backup"

    local backup_dir="$SCRIPT_DIR/backups/backup-$(date +%Y%m%d-%H%M%S)"
    mkdir -p "$backup_dir"

    podman run --rm -v webui_neo4j_data:/data -v "$backup_dir":/backup alpine \
      tar czf /backup/neo4j_data.tar.gz -C /data .

    podman run --rm -v webui_clickhouse_data:/data -v "$backup_dir":/backup alpine \
      tar czf /backup/clickhouse_data.tar.gz -C /data .

    print_success "Backup: $backup_dir"
}

cmd_doctor() {
    if [ ! -f "$SCRIPT_DIR/aiops-doctor.sh" ]; then
        print_error "aiops-doctor.sh не найден!"
        exit 1
    fi

    bash "$SCRIPT_DIR/aiops-doctor.sh"
}

cmd_seed() {
    print_header "Seed Data $(get_env_label)"
    
    check_prerequisites
    
    # Deps всегда dev
    local NEO4J_CONTAINER=$(get_deps_container_name "neo4j")
    
    if ! podman ps --filter "name=$NEO4J_CONTAINER" --filter "status=running" --format '{{.Names}}' | grep -q "$NEO4J_CONTAINER"; then
        print_error "Neo4j не запущен! Запустите: ./aiops-stack.sh start"
        exit 1
    fi
    
    seed_production_data
    print_success "Готово! Проверьте: ./aiops-stack.sh health"
}

show_help() {
    cat <<EOF
${CYAN}╔════════════════════════════════════════════════════════╗
║         AIOps Stack Manager v${VERSION}                ║
║         Dev/Prod Ready with Auto-Diagnostics           ║
╚════════════════════════════════════════════════════════╝${NC}

${GREEN}Использование:${NC} $0 [команда]

${YELLOW}🚀 КОМАНДЫ:${NC}
  ${GREEN}init${NC}            Первая инициализация
  ${GREEN}start${NC}           Запуск
  ${GREEN}stop${NC}            Остановка
  ${GREEN}restart${NC}         Перезапуск
  ${GREEN}status${NC}          Статус
  ${GREEN}logs${NC} [svc]      Логи (backend|frontend|neo4j|clickhouse)
  ${GREEN}rebuild${NC} [svc]   Пересборка
  ${GREEN}health${NC}          Quick health check
  ${GREEN}seed${NC}            🌱 Создать seed данные (prod)
  ${GREEN}doctor${NC}          🩺 Полная диагностика
  ${GREEN}clean${NC}           Удалить всё
  ${GREEN}backup${NC}          Backup
  ${GREEN}help${NC}            Справка

${YELLOW}🔀 РЕЖИМЫ:${NC}
  ${CYAN}ENV_MODE=dev${NC}  ./aiops-stack.sh start   # Development (default)
  ${MAGENTA}ENV_MODE=prod${NC} ./aiops-stack.sh start   # Production

${YELLOW}📖 ПРИМЕРЫ:${NC}
  # Dev на ноутбуке
  ./aiops-stack.sh init
  ./aiops-stack.sh doctor

  # Prod на стационарном ПК
  ENV_MODE=prod ./aiops-stack.sh init
  ENV_MODE=prod ./aiops-stack.sh start

${YELLOW}🌐 URL:${NC}
  Frontend:   ${CYAN}http://localhost:3003${NC}
  Backend:    ${CYAN}http://localhost:8000${NC}
  Swagger:    ${CYAN}http://localhost:8000/docs${NC}
EOF
}

# ============================================
# MAIN
# ============================================
main() {
    cd "$SCRIPT_DIR"

    case "${1:-help}" in
        init)       cmd_init ;;
        start)      cmd_start ;;
        stop)       cmd_stop ;;
        restart)    cmd_restart ;;
        status)     cmd_status ;;
        logs)       cmd_logs "${2:-}" ;;
        rebuild)    cmd_rebuild "${2:-}" ;;
        clean)      cmd_clean ;;
        health)     cmd_health ;;
        seed)       cmd_seed ;;  # ← НОВАЯ КОМАНДА
        backup)     cmd_backup ;;
        doctor)     cmd_doctor ;;
        version)    echo "v${VERSION}" ;;
        help|--help|-h) show_help ;;
        *)
            print_error "Неизвестная команда: $1"
            show_help
            exit 1
            ;;
    esac
}

main "$@"
