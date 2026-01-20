#!/bin/bash
# ============================================
# AIOps Doctor - Полная диагностика системы
# Проверка всех endpoints + Frontend pages
# ============================================

set -euo pipefail

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m'

# Counters
TOTAL_CHECKS=0
PASSED_CHECKS=0
FAILED_CHECKS=0
WARNING_CHECKS=0

# Report
REPORT_FILE="aiops-doctor-report-$(date +%Y%m%d-%H%M%S).txt"

# ============================================
# HELPERS
# ============================================
print_header() {
    echo -e "${BLUE}╔════════════════════════════════════════════════════════╗${NC}"
    echo -e "${BLUE}║ $1${NC}                                                ║"
    echo -e "${BLUE}╚════════════════════════════════════════════════════════╝${NC}"
}

check_endpoint() {
    local name="$1"
    local url="$2"
    local expected_status="${3:-200}"
    local check_json="${4:-true}"

    TOTAL_CHECKS=$((TOTAL_CHECKS + 1))

    echo -n "  [$TOTAL_CHECKS] $name ... "

    local response_code
    local response_body

    response_code=$(curl -s -o /tmp/doctor_response.json -w "%{http_code}" "$url" 2>/dev/null || echo "000")
    response_body=$(cat /tmp/doctor_response.json 2>/dev/null || echo "")

    if [ "$response_code" = "$expected_status" ]; then
        if [ "$check_json" = "true" ]; then
            if echo "$response_body" | jq . >/dev/null 2>&1; then
                echo -e "${GREEN}✅ OK${NC} (HTTP $response_code)"
                echo "[$TOTAL_CHECKS] ✅ $name - HTTP $response_code" >> "$REPORT_FILE"
                PASSED_CHECKS=$((PASSED_CHECKS + 1))
            else
                echo -e "${YELLOW}⚠️  WARN${NC} (HTTP $response_code, invalid JSON)"
                echo "[$TOTAL_CHECKS] ⚠️  $name - Invalid JSON" >> "$REPORT_FILE"
                WARNING_CHECKS=$((WARNING_CHECKS + 1))
            fi
        else
            echo -e "${GREEN}✅ OK${NC} (HTTP $response_code)"
            echo "[$TOTAL_CHECKS] ✅ $name - HTTP $response_code" >> "$REPORT_FILE"
            PASSED_CHECKS=$((PASSED_CHECKS + 1))
        fi
    else
        echo -e "${RED}❌ FAIL${NC} (HTTP $response_code, expected $expected_status)"
        echo "[$TOTAL_CHECKS] ❌ $name - HTTP $response_code (expected $expected_status)" >> "$REPORT_FILE"
        echo "  Response: $response_body" >> "$REPORT_FILE"
        FAILED_CHECKS=$((FAILED_CHECKS + 1))
    fi
}

check_json_field() {
    local name="$1"
    local url="$2"
    local jq_query="$3"
    local expected="$4"

    TOTAL_CHECKS=$((TOTAL_CHECKS + 1))

    echo -n "  [$TOTAL_CHECKS] $name ... "

    local response
    response=$(curl -s "$url" 2>/dev/null || echo "{}")

    local actual
    actual=$(echo "$response" | jq -r "$jq_query" 2>/dev/null || echo "null")

    if [ "$actual" = "$expected" ]; then
        echo -e "${GREEN}✅ OK${NC} ($actual)"
        echo "[$TOTAL_CHECKS] ✅ $name - $actual" >> "$REPORT_FILE"
        PASSED_CHECKS=$((PASSED_CHECKS + 1))
    else
        echo -e "${RED}❌ FAIL${NC} (got: $actual, expected: $expected)"
        echo "[$TOTAL_CHECKS] ❌ $name - got: $actual, expected: $expected" >> "$REPORT_FILE"
        FAILED_CHECKS=$((FAILED_CHECKS + 1))
    fi
}

# ============================================
# CHECKS
# ============================================

echo "" > "$REPORT_FILE"
echo "AIOps Doctor Report - $(date)" >> "$REPORT_FILE"
echo "========================================" >> "$REPORT_FILE"
echo "" >> "$REPORT_FILE"

print_header "🩺 AIOps Doctor - Полная диагностика системы"

# 1. BACKEND API ENDPOINTS
print_header "1️⃣  Backend API Endpoints"

check_endpoint "Health Check" "http://localhost:8000/api/health" 200
check_json_field "Health Status" "http://localhost:8000/api/health" ".status" "healthy"

check_endpoint "Incidents List" "http://localhost:8000/api/incidents" 200
check_json_field "Incidents Total" "http://localhost:8000/api/incidents" ".total" "0"

check_endpoint "Providers" "http://localhost:8000/api/providers" 200
check_json_field "Active Provider" "http://localhost:8000/api/providers" ".active" "ollama"

check_endpoint "Audit Logs" "http://localhost:8000/api/audit-logs" 200

check_endpoint "Metrics" "http://localhost:8000/api/metrics" 200

check_endpoint "Metrics Timeseries" "http://localhost:8000/api/metrics/timeseries?windowhours=4&stepminutes=10" 200

check_endpoint "Metrics Severity" "http://localhost:8000/api/metrics/severity" 200

check_endpoint "Evaluation Summary" "http://localhost:8000/api/evaluation/summary" 200

check_endpoint "Evaluation Runs" "http://localhost:8000/api/evaluation/runs" 200

check_endpoint "Approvals" "http://localhost:8000/api/approvals" 200

check_endpoint "Admin Ollama Status" "http://localhost:8000/api/admin/ollama/status" 200

check_endpoint "Admin vLLM Status" "http://localhost:8000/api/admin/vllm/status" 200

check_endpoint "K8s Namespaces" "http://localhost:8000/api/k8s/namespaces" 404 false

check_endpoint "Predictive Alerts" "http://localhost:8000/api/predictive/alerts" 200

check_endpoint "Self-Healing Stats" "http://localhost:8000/api/self-healing/stats" 200

check_endpoint "GitOps Diff" "http://localhost:8000/api/gitops/diff" 200

check_endpoint "Swagger Docs" "http://localhost:8000/docs" 200 false

check_endpoint "OpenAPI JSON" "http://localhost:8000/openapi.json" 200

# 2. FRONTEND PAGES
print_header "2️⃣  Frontend Pages"

check_endpoint "Home Page" "http://localhost:3003/" 200 false

check_endpoint "Incidents Page" "http://localhost:3003/aiops/incidents" 200 false

check_endpoint "Evaluation Page" "http://localhost:3003/aiops/evaluation" 200 false

check_endpoint "Audit Page" "http://localhost:3003/aiops/audit" 200 false

check_endpoint "Approvals Page" "http://localhost:3003/approvals" 200 false

check_endpoint "DevInfra Page" "http://localhost:3003/devinfra" 200 false

check_endpoint "Metrics Page" "http://localhost:3003/metrics" 200 false

check_endpoint "Settings Page" "http://localhost:3003/settings" 200 false

# 3. FRONTEND API ROUTES
print_header "3️⃣  Frontend API Routes"

check_endpoint "Frontend /api/env" "http://localhost:3003/api/env" 200

check_endpoint "Frontend /api/incidents" "http://localhost:3003/api/incidents" 200

check_endpoint "Frontend /api/metrics" "http://localhost:3003/api/metrics" 200

check_endpoint "Frontend /api/providers" "http://localhost:3003/api/providers" 200

check_endpoint "Frontend /api/audit-logs" "http://localhost:3003/api/audit-logs" 200

check_endpoint "Frontend /api/approvals" "http://localhost:3003/api/approvals" 200

check_endpoint "Frontend /api/evaluation/summary" "http://localhost:3003/api/evaluation/summary" 200

check_endpoint "Frontend /api/evaluation/runs" "http://localhost:3003/api/evaluation/runs" 200

# 4. DATABASE CHECKS
print_header "4️⃣  Database Connectivity"

TOTAL_CHECKS=$((TOTAL_CHECKS + 1))
echo -n "  [$TOTAL_CHECKS] Neo4j Connection ... "
if podman exec aiops-neo4j-dev cypher-shell -u neo4j -p password "RETURN 1" >/dev/null 2>&1; then
    echo -e "${GREEN}✅ OK${NC}"
    echo "[$TOTAL_CHECKS] ✅ Neo4j Connection" >> "$REPORT_FILE"
    PASSED_CHECKS=$((PASSED_CHECKS + 1))
else
    echo -e "${RED}❌ FAIL${NC}"
    echo "[$TOTAL_CHECKS] ❌ Neo4j Connection" >> "$REPORT_FILE"
    FAILED_CHECKS=$((FAILED_CHECKS + 1))
fi

TOTAL_CHECKS=$((TOTAL_CHECKS + 1))
echo -n "  [$TOTAL_CHECKS] ClickHouse Connection ... "
if podman exec aiops-clickhouse-dev clickhouse-client --query "SELECT 1" >/dev/null 2>&1; then
    echo -e "${GREEN}✅ OK${NC}"
    echo "[$TOTAL_CHECKS] ✅ ClickHouse Connection" >> "$REPORT_FILE"
    PASSED_CHECKS=$((PASSED_CHECKS + 1))
else
    echo -e "${RED}❌ FAIL${NC}"
    echo "[$TOTAL_CHECKS] ❌ ClickHouse Connection" >> "$REPORT_FILE"
    FAILED_CHECKS=$((FAILED_CHECKS + 1))
fi

TOTAL_CHECKS=$((TOTAL_CHECKS + 1))
echo -n "  [$TOTAL_CHECKS] ClickHouse DB 'otel' ... "
if podman exec aiops-clickhouse-dev clickhouse-client --query "SHOW TABLES FROM otel" 2>/dev/null | grep -q "audit_logs"; then
    echo -e "${GREEN}✅ OK${NC}"
    echo "[$TOTAL_CHECKS] ✅ ClickHouse DB 'otel' initialized" >> "$REPORT_FILE"
    PASSED_CHECKS=$((PASSED_CHECKS + 1))
else
    echo -e "${RED}❌ FAIL${NC}"
    echo "[$TOTAL_CHECKS] ❌ ClickHouse DB 'otel' not initialized" >> "$REPORT_FILE"
    FAILED_CHECKS=$((FAILED_CHECKS + 1))
fi

# 5. CONTAINER STATUS
print_header "5️⃣  Container Status"

for container in aiops-backend-dev aiops-frontend-dev aiops-neo4j-dev aiops-clickhouse-dev; do
    TOTAL_CHECKS=$((TOTAL_CHECKS + 1))
    echo -n "  [$TOTAL_CHECKS] $container ... "

    if podman ps --filter "name=$container" --filter "status=running" --format '{{.Names}}' | grep -q "$container"; then
        echo -e "${GREEN}✅ Running${NC}"
        echo "[$TOTAL_CHECKS] ✅ $container - Running" >> "$REPORT_FILE"
        PASSED_CHECKS=$((PASSED_CHECKS + 1))
    else
        echo -e "${RED}❌ Not Running${NC}"
        echo "[$TOTAL_CHECKS] ❌ $container - Not Running" >> "$REPORT_FILE"
        FAILED_CHECKS=$((FAILED_CHECKS + 1))
    fi
done

# ============================================
# SUMMARY
# ============================================
print_header "📊 Итоговый отчет"

echo ""
echo "  Всего проверок:  $TOTAL_CHECKS"
echo -e "  ${GREEN}Успешно:         $PASSED_CHECKS${NC}"
echo -e "  ${RED}Ошибок:          $FAILED_CHECKS${NC}"
echo -e "  ${YELLOW}Предупреждений:  $WARNING_CHECKS${NC}"
echo ""

if [ $FAILED_CHECKS -eq 0 ]; then
    echo -e "${GREEN}╔═══════════════════════════════════════════╗${NC}"
    echo -e "${GREEN}║   ✅ Все проверки пройдены успешно!       ║${NC}"
    echo -e "${GREEN}╚═══════════════════════════════════════════╝${NC}"
else
    echo -e "${RED}╔═══════════════════════════════════════════╗${NC}"
    echo -e "${RED}║   ⚠️  Найдены проблемы! См. отчет ниже     ║${NC}"
    echo -e "${RED}╚═══════════════════════════════════════════╝${NC}"
fi

echo ""
echo -e "${CYAN}📄 Полный отчет сохранен: $REPORT_FILE${NC}"
echo ""
echo "Отправьте этот файл для диагностики:"
echo -e "${YELLOW}cat $REPORT_FILE${NC}"

# Append summary to report
echo "" >> "$REPORT_FILE"
echo "========================================" >> "$REPORT_FILE"
echo "SUMMARY" >> "$REPORT_FILE"
echo "========================================" >> "$REPORT_FILE"
echo "Total Checks: $TOTAL_CHECKS" >> "$REPORT_FILE"
echo "Passed: $PASSED_CHECKS" >> "$REPORT_FILE"
echo "Failed: $FAILED_CHECKS" >> "$REPORT_FILE"
echo "Warnings: $WARNING_CHECKS" >> "$REPORT_FILE"

# Clean up temp file
rm -f /tmp/doctor_response.json

exit $FAILED_CHECKS
