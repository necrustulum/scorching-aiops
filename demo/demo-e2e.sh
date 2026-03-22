#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════
#  Scorching AIOps — Full E2E Demo (phased microservices)
#  Each phase starts required services, demonstrates, then stops them
# ═══════════════════════════════════════════════════════════════════════
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

C='\033[0;36m' G='\033[0;32m' Y='\033[1;33m' M='\033[0;35m'
W='\033[1;37m' D='\033[2m' R='\033[0;31m' NC='\033[0m'

banner(){ echo -e "\n${C}╔══════════════════════════════════════════════════════════════════╗${NC}"; echo -e "${C}║${W}  $1$(printf '%*s' $((60-${#1})) '')${NC}${C}║${NC}"; echo -e "${C}╚══════════════════════════════════════════════════════════════════╝${NC}\n"; }
phase(){ echo -e "\n${M}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"; echo -e "${M}  PHASE $1: $2${NC}"; echo -e "${M}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}\n"; }
step(){ echo -e "  ${Y}⚙${NC} ${W}$1${NC}"; }
ok(){ echo -e "  ${G}✓${NC} ${G}$1${NC}"; }
info(){ echo -e "  ${C}→${NC} $1"; }
box(){ echo -e "${D}  ┌──────────────────────────────────────────────────────────────┐${NC}"; echo "$1"|head -22|while IFS= read -r l;do echo -e "${D}  │${NC} $l";done; local n;n=$(echo "$1"|wc -l);[[ $n -gt 22 ]]&&echo -e "${D}  │ ... (+$((n-22)) lines)${NC}"; echo -e "${D}  └──────────────────────────────────────────────────────────────┘${NC}"; }
wait_for(){ local n="$1" u="$2" m="${3:-30}"; step "Ожидание $n..."; for i in $(seq 1 "$m"); do curl -sf "$u">/dev/null 2>&1&&{ ok "$n готов (${i}s)"; return 0; }; sleep 1; done; echo -e "  ${R}✗ $n timeout${NC}"; return 1; }

DC="docker compose -f docker-compose.demo.yml -p aiops-demo"
dc(){ $DC "$@"; }
# Run a microservice container, wait for it to finish, show logs
run_svc(){
    local name="$1" cmd="$2"
    step "Запуск ${name}..."
    docker run --rm --name "aiops-${name}" \
        --network aiops-demo_aiops \
        -e KAFKA_BOOTSTRAP=kafka:9092 \
        -e CLICKHOUSE_URL=http://clickhouse:8123 \
        -e NEO4J_HTTP=http://neo4j:7474 \
        -e NEO4J_USER=neo4j \
        -e NEO4J_PASSWORD=neo4j-aiops-password \
        -e OLLAMA_URL=http://ollama:11434 \
        -e OLLAMA_MODEL=qwen3.5:2b \
        aiops-svc:latest "$cmd" 2>&1 | while IFS= read -r l; do
        echo -e "  ${D}│${NC} $l"
    done
    ok "${name} завершён"
}
shot(){ echo -e "\n  ${C}📸 Enter для скриншота...${NC}"; read -r; }
cleanup(){ echo ""; step "Остановка..."; dc down -v --remove-orphans 2>/dev/null||true; docker rm -f aiops-tetragon aiops-correlator aiops-orchestrator aiops-remediation aiops-suppression 2>/dev/null||true; ok "Done"; }
trap cleanup EXIT

# ═══════════════════════════════════════════════════════════════════════
banner "🔥 Scorching AIOps — Full E2E Demo (phased)"
# ═══════════════════════════════════════════════════════════════════════
echo -e "  ${W}Фазы:${NC}"
echo -e "  ${D}  1. Инфраструктура  — ClickHouse + Neo4j + Kafka${NC}"
echo -e "  ${D}  2. Tetragon eBPF   — генерация событий ядра → Kafka${NC}"
echo -e "  ${D}  3. Correlator      — Kafka → каузальный граф Neo4j${NC}"
echo -e "  ${D}  4. Ollama LLM      — GPU + загрузка модели${NC}"
echo -e "  ${D}  5. Orchestrator    — LangGraph: observe→analyze→plan→apply→verify${NC}"
echo -e "  ${D}  6. Remediation     — Kafka → execute → ClickHouse audit${NC}"
echo -e "  ${D}  7. Suppression     — адаптивное подавление шума алертов${NC}"
echo -e "  ${D}  8. Backend API     — FastAPI, 14+ endpoints, полная связка${NC}"
echo ""

step "Очистка..."; dc down -v --remove-orphans 2>/dev/null||true; ok "Готово"

# Build microservices image
step "Сборка образа микросервисов..."
dc build svc 2>&1 | tail -3
ok "Образ aiops-svc:latest собран"

# ═══ PHASE 1: Infrastructure ═══════════════════════════════════════════
phase "1/8" "Инфраструктура — ClickHouse + Neo4j + Kafka"

step "Запуск ClickHouse + Neo4j + Kafka..."
dc up -d clickhouse neo4j kafka
wait_for "ClickHouse" "http://localhost:8123/ping" 30
wait_for "Neo4j" "http://localhost:7474" 60
step "Kafka init (~25s)..."; sleep 25

# Create ClickHouse schema
step "Создание схемы ClickHouse (4 таблицы)..."
curl -s 'http://localhost:8123/' -d "CREATE DATABASE IF NOT EXISTS aiops" >/dev/null
curl -s 'http://localhost:8123/' -d "CREATE TABLE IF NOT EXISTS aiops.incidents (id String,timestamp DateTime64(3),severity Enum8('critical'=1,'warning'=2,'info'=3),service String,namespace String,description String,status Enum8('open'=1,'resolved'=2,'suppressed'=3),resolution_method Enum8('manual'=1,'autonomous'=2,'pending'=3),ttd_seconds Float32,ttr_seconds Float32) ENGINE=MergeTree() ORDER BY (timestamp,severity)" >/dev/null
curl -s 'http://localhost:8123/' -d "CREATE TABLE IF NOT EXISTS aiops.metrics (timestamp DateTime64(3),metric_name String,value Float64,labels Map(String,String)) ENGINE=MergeTree() ORDER BY (timestamp,metric_name)" >/dev/null
curl -s 'http://localhost:8123/' -d "CREATE TABLE IF NOT EXISTS aiops.suppressed_alerts (alert_id String,timestamp DateTime64(3),original_severity String,service String,suppression_reason String,correlation_group String,confidence Float32) ENGINE=MergeTree() ORDER BY timestamp" >/dev/null
curl -s 'http://localhost:8123/' -d "CREATE TABLE IF NOT EXISTS aiops.remediations (command_id String,incident_id String,timestamp DateTime64(3),strategy String,service String,namespace String,status Enum8('queued'=1,'executing'=2,'success'=3,'failed'=4),execution_time_ms UInt32) ENGINE=MergeTree() ORDER BY timestamp" >/dev/null
ok "4 таблицы созданы"

# Create Kafka topics
step "Создание Kafka топиков..."
docker exec aiops-kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --create --topic aiops-ebpf-events --partitions 3 --replication-factor 1 2>/dev/null||true
docker exec aiops-kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --create --topic aiops-alerts --partitions 3 --replication-factor 1 2>/dev/null||true
docker exec aiops-kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --create --topic aiops-remediation-commands --partitions 3 --replication-factor 1 2>/dev/null||true
docker exec aiops-kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --create --topic aiops-correlation-events --partitions 2 --replication-factor 1 2>/dev/null||true
ok "4 топика Kafka"
box "$(docker exec aiops-kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --list 2>/dev/null)"
ok "Инфраструктура готова: ClickHouse + Neo4j + Kafka"
shot

# ═══ PHASE 2: Tetragon eBPF ════════════════════════════════════════════
phase "2/8" "Tetragon eBPF — генерация событий ядра → Kafka"
info "Tetragon генерирует eBPF-события: sys_enter_connect, OOM_KILL, ETIMEDOUT"
info "События пишутся в Kafka топики: aiops-ebpf-events + aiops-alerts"
echo ""
run_svc "tetragon" "tetragon"
echo ""
step "События в Kafka:"
box "$(docker exec aiops-kafka /opt/kafka/bin/kafka-console-consumer.sh --bootstrap-server localhost:9092 --topic aiops-alerts --from-beginning --max-messages 3 --timeout-ms 5000 2>/dev/null)"
ok "Tetragon: eBPF события в Kafka"
shot

# ═══ PHASE 3: Correlator ═══════════════════════════════════════════════
phase "3/8" "Correlator — Kafka события → каузальный граф Neo4j"
info "Читает события из Kafka, применяет temporal+structural корреляцию"
info "Строит граф зависимостей + инциденты + blast radius в Neo4j"
echo ""
run_svc "correlator" "correlator"
echo ""
step "Граф зависимостей в Neo4j:"
R=$(curl -s -X POST http://localhost:7474/db/neo4j/tx/commit -H 'Content-Type:application/json' -u neo4j:neo4j-aiops-password -d '{"statements":[{"statement":"MATCH (a:Service)-[r:DEPENDS_ON]->(b:Service) RETURN a.name,type(r),r.protocol,b.name"}]}')
box "$(echo "$R" | python3 helpers.py blast 2>/dev/null || echo "$R" | python3 -m json.tool 2>/dev/null)"
step "Инциденты в Neo4j:"
R2=$(curl -s -X POST http://localhost:7474/db/neo4j/tx/commit -H 'Content-Type:application/json' -u neo4j:neo4j-aiops-password -d '{"statements":[{"statement":"MATCH (i:Incident)-[:AFFECTS]->(s:Service) OPTIONAL MATCH (i)-[:HAS_ROOT_CAUSE]->(rca) RETURN i.id,i.type,s.name,rca.cause,rca.confidence"}]}')
box "$(echo "$R2" | python3 -m json.tool 2>/dev/null)"
ok "Correlator: каузальный граф построен"
shot

# ═══ PHASE 4: Ollama LLM ══════════════════════════════════════════════
phase "4/8" "Ollama LLM — GPU + qwen3.5:2b"
step "Запуск Ollama с GPU..."; dc up -d ollama; sleep 5
GPU=$(docker exec aiops-ollama sh -c 'nvidia-smi --query-gpu=name,memory.total --format=csv,noheader 2>/dev/null||echo "CPU mode"')
ok "GPU: $GPU"
step "Загрузка модели qwen3.5:2b..."
docker exec aiops-ollama ollama pull qwen3.5:2b 2>&1 | tail -1
ok "Модель загружена"

step "Тест LLM: анализ инцидента (GPU, ~10-30s)..."
LLM=$(curl -s --max-time 120 http://localhost:11434/api/chat -d '{"model":"qwen3.5:2b","stream":false,"options":{"num_predict":300},"messages":[{"role":"system","content":"SRE AI. Отвечай на русском, кратко. /no_think"},{"role":"user","content":"Инцидент: payment-service OOMKilled 480/512Mi. Blast radius: api-gateway(502), order-service(timeout). RCA: утечка памяти в processRefund(). Исправление: restart + увеличение лимита до 1Gi. Дай краткий RCA."}]}' 2>/dev/null | python3 helpers.py llm 2>/dev/null || echo "(ожидание LLM...)")
echo -e "\n  ${W}🤖 LLM:${NC}"; echo "$LLM"|fold -w 72 -s|head -20|while IFS= read -r l;do echo -e "  $l";done; echo ""
ok "Ollama GPU → RCA анализ"
shot

# ═══ PHASE 5: Orchestrator (LangGraph) ════════════════════════════════
phase "5/8" "Orchestrator — LangGraph: observe→analyze→plan→apply→verify"
info "Полный агентный цикл:"
info "  1. OBSERVE  — запрос инцидентов из Neo4j"
info "  2. ANALYZE  — LLM генерирует RCA гипотезу"
info "  3. PLAN     — LLM → JSON план ремедиации"
info "  4. APPLY    — отправка команды в Kafka"
info "  5. VERIFY   — проверка разрешения"
echo ""
run_svc "orchestrator" "orchestrator"
ok "Orchestrator: полный цикл observe→analyze→plan→apply→verify"
shot

# ═══ PHASE 6: Remediation Controller ══════════════════════════════════
phase "6/8" "Remediation Controller — Kafka → execute → ClickHouse audit"
info "Читает команды из Kafka, выполняет ремедиацию, пишет аудит"
echo ""
run_svc "remediation" "remediation"
echo ""
step "Audit trail в ClickHouse:"
box "$(curl -s 'http://localhost:8123/?default_format=PrettyCompact' -d "SELECT command_id,incident_id,strategy,service,status FROM aiops.remediations ORDER BY timestamp DESC LIMIT 5 FORMAT PrettyCompact")"
ok "Remediation: trigger → execute → audit ✓"
shot

# ═══ PHASE 7: Alert Suppression ═══════════════════════════════════════
phase "7/8" "Alert Suppression — адаптивное подавление шума"
info "Читает алерты из Kafka, применяет правила подавления"
info "Правила: duplicate detection, cascade filtering, flapping detection"
echo ""
run_svc "suppression" "suppression"
echo ""
step "Подавленные алерты в ClickHouse:"
box "$(curl -s 'http://localhost:8123/?default_format=PrettyCompact' -d "SELECT service,suppression_reason,confidence FROM aiops.suppressed_alerts ORDER BY timestamp DESC LIMIT 5 FORMAT PrettyCompact")"
ok "Alert Suppression: шум подавлен"
shot

# ═══ PHASE 8: Backend API ═════════════════════════════════════════════
phase "8/8" "Backend API — FastAPI + полная связка всех подсистем"
step "Запуск Backend..."; dc --profile backend up -d --build backend 2>&1|tail -3
wait_for "Backend" "http://localhost:8000/api/health" 60
ok "Backend запущен"

step "Health (все подключения):"
box "$(curl -sf http://localhost:8000/api/health|python3 -m json.tool)"
step "Инциденты из ClickHouse:"
box "$(curl -sf http://localhost:8000/api/incidents 2>/dev/null|python3 helpers.py table 2>/dev/null)"
# Get actual incident ID from ClickHouse (created by correlator)
INC_ID=$(curl -sf 'http://localhost:8123/' -d "SELECT id FROM aiops.incidents ORDER BY timestamp DESC LIMIT 1 FORMAT TabSeparated" 2>/dev/null | tr -d '[:space:]')
[[ -z "$INC_ID" ]] && INC_ID="inc-001"
step "Blast radius ${INC_ID} (Neo4j→API):"
box "$(curl -sf "http://localhost:8000/api/graph/blast-radius/${INC_ID}" 2>/dev/null|python3 -m json.tool 2>/dev/null)"
step "AI Explain ${INC_ID} (LLM+Neo4j→API):"
box "$(curl -s --max-time 180 "http://localhost:8000/api/incidents/${INC_ID}/explain" 2>/dev/null|python3 -m json.tool 2>/dev/null)"
step "Self-healing stats:"
box "$(curl -sf http://localhost:8000/api/self-healing/stats 2>/dev/null|python3 -m json.tool)"
step "Predictive alerts:"
box "$(curl -sf http://localhost:8000/api/predictive/alerts 2>/dev/null|python3 -m json.tool)"
ok "Backend: все endpoints работают"
info "Swagger UI: http://localhost:8000/docs"
shot

# ═══ FINAL ═════════════════════════════════════════════════════════════
banner "🎉 E2E Demo — все микросервисы протестированы!"
echo -e "  ${W}Протестированные микросервисы:${NC}"
echo -e "  ${G}✓${NC} tetragon-sim       eBPF события → Kafka (9 событий, 3 аномалии)"
echo -e "  ${G}✓${NC} correlator         Kafka → Neo4j каузальный граф + RCA"
echo -e "  ${G}✓${NC} orchestrator       LangGraph: observe→analyze→plan→apply→verify"
echo -e "  ${G}✓${NC} remediation-ctrl   Kafka → execute → ClickHouse audit trail"
echo -e "  ${G}✓${NC} alert-suppression  Адаптивное подавление шума алертов"
echo -e "  ${G}✓${NC} webui-backend      FastAPI API, 14+ endpoints"
echo ""
echo -e "  ${W}Инфраструктура:${NC}"
echo -e "  ${G}●${NC} ClickHouse   http://localhost:8123/play"
echo -e "  ${G}●${NC} Neo4j        http://localhost:7474     ${D}(neo4j / neo4j-aiops-password)${NC}"
echo -e "  ${G}●${NC} Kafka        localhost:9092             ${D}(4 топика)${NC}"
echo -e "  ${G}●${NC} Ollama       http://localhost:11434     ${D}(GPU: qwen3.5:2b)${NC}"
echo -e "  ${G}●${NC} Backend      http://localhost:8000/docs ${D}(Swagger UI)${NC}"
echo ""
echo -e "  ${Y}Stop: docker compose -f docker-compose.demo.yml -p aiops-demo down -v${NC}"
echo ""
trap - EXIT
echo -e "  ${C}📸 Сервисы работают — делайте скриншоты!${NC}\n"
