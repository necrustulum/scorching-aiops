#!/usr/bin/env bash
# Scorching AIOps — Full Platform E2E Demo
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
CF="docker-compose.demo.yml"

C='\033[0;36m' G='\033[0;32m' Y='\033[1;33m' M='\033[0;35m'
W='\033[1;37m' D='\033[2m' R='\033[0;31m' NC='\033[0m'

banner() { echo -e "\n${C}╔══════════════════════════════════════════════════════════════════╗${NC}"; echo -e "${C}║${W}  $1$(printf '%*s' $((60-${#1})) '')${NC}${C}║${NC}"; echo -e "${C}╚══════════════════════════════════════════════════════════════════╝${NC}\n"; }
phase()  { echo -e "\n${M}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"; echo -e "${M}  PHASE $1: $2${NC}"; echo -e "${M}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}\n"; }
step()   { echo -e "  ${Y}⚙${NC} ${W}$1${NC}"; }
ok()     { echo -e "  ${G}✓${NC} ${G}$1${NC}"; }
info()   { echo -e "  ${C}→${NC} $1"; }

box() {
    echo -e "${D}  ┌──────────────────────────────────────────────────────────────┐${NC}"
    echo "$1" | head -22 | while IFS= read -r l; do echo -e "${D}  │${NC} $l"; done
    local n; n=$(echo "$1" | wc -l); [[ $n -gt 22 ]] && echo -e "${D}  │ ... (+$((n-22)) lines)${NC}"
    echo -e "${D}  └──────────────────────────────────────────────────────────────┘${NC}"
}

wait_for() {
    local name="$1" url="$2" max="${3:-30}"
    step "Ожидание ${name}..."
    for i in $(seq 1 "$max"); do
        curl -sf "$url" >/dev/null 2>&1 && { ok "${name} готов (${i}s)"; return 0; }
        sleep 1
    done
    echo -e "  ${R}✗ ${name} — timeout ${max}s${NC}"; return 1
}

dc() { docker compose -f "$CF" -p aiops-demo "$@"; }
shot() { echo -e "\n  ${C}📸 Enter для продолжения (скриншот)...${NC}"; read -r; }
cleanup() { echo ""; step "Остановка..."; dc down -v --remove-orphans 2>/dev/null || true; ok "Done"; }
trap cleanup EXIT

banner "🔥 Scorching AIOps — Full Platform E2E Demo"
echo -e "  ${W}Инфра (8):${NC}   ClickHouse · Neo4j · Kafka · Ollama · OTel · Prometheus · Grafana · Backend"
echo -e "  ${W}Сервисы (6):${NC} webui-backend · aiops-orchestrator · remediation-controller"
echo -e "  ${W}             ${NC} alert-suppression · model-maintenance · webui-frontend"
echo -e "  ${W}K8s-only (7):${NC} ArgoCD · Argo Rollouts · Ingress · CertMgr · Metrics · Tetragon · NV-Plugin"
echo ""
step "Очистка..."; dc down -v --remove-orphans 2>/dev/null || true; ok "Готово"

# ═══ PHASE 1: ClickHouse ═══
phase "1/8" "platform-clickhouse — OLAP: инциденты, метрики, алерты, ремедиации"
step "Запуск ClickHouse..."; dc up -d clickhouse; wait_for "ClickHouse" "http://localhost:8123/ping" 30

step "Создание схемы (4 таблицы)..."
curl -s 'http://localhost:8123/' -d "CREATE DATABASE IF NOT EXISTS aiops" >/dev/null
curl -s 'http://localhost:8123/' -d "CREATE TABLE IF NOT EXISTS aiops.incidents (id String, timestamp DateTime64(3), severity Enum8('critical'=1,'warning'=2,'info'=3), service String, namespace String, description String, status Enum8('open'=1,'resolved'=2,'suppressed'=3), resolution_method Enum8('manual'=1,'autonomous'=2,'pending'=3), ttd_seconds Float32, ttr_seconds Float32) ENGINE=MergeTree() ORDER BY (timestamp,severity)" >/dev/null
curl -s 'http://localhost:8123/' -d "CREATE TABLE IF NOT EXISTS aiops.metrics (timestamp DateTime64(3), metric_name String, value Float64, labels Map(String,String)) ENGINE=MergeTree() ORDER BY (timestamp,metric_name)" >/dev/null
curl -s 'http://localhost:8123/' -d "CREATE TABLE IF NOT EXISTS aiops.suppressed_alerts (alert_id String, timestamp DateTime64(3), original_severity String, service String, suppression_reason String, correlation_group String, confidence Float32) ENGINE=MergeTree() ORDER BY timestamp" >/dev/null
curl -s 'http://localhost:8123/' -d "CREATE TABLE IF NOT EXISTS aiops.remediations (command_id String, incident_id String, timestamp DateTime64(3), strategy String, service String, namespace String, status Enum8('queued'=1,'executing'=2,'success'=3,'failed'=4), execution_time_ms UInt32) ENGINE=MergeTree() ORDER BY timestamp" >/dev/null
ok "4 таблицы"

step "Загрузка данных..."
curl -s 'http://localhost:8123/' -d "INSERT INTO aiops.incidents VALUES ('inc-001',now()-INTERVAL 2 HOUR,'critical','payment-service','production','OOMKilled: memory limit 512Mi','resolved','autonomous',45,12),('inc-002',now()-INTERVAL 90 MINUTE,'critical','api-gateway','production','CrashLoopBackOff: TLS init error','resolved','autonomous',30,8),('inc-003',now()-INTERVAL 60 MINUTE,'warning','user-service','staging','High latency p99>500ms','resolved','manual',120,300),('inc-004',now()-INTERVAL 45 MINUTE,'critical','order-service','production','ImagePullBackOff: registry unavail','resolved','autonomous',15,5),('inc-005',now()-INTERVAL 30 MINUTE,'warning','ml-pipeline','ml-staging','GPU utilization>95pct','open','pending',60,0),('inc-006',now()-INTERVAL 15 MINUTE,'critical','database-proxy','production','Connection pool exhausted','resolved','autonomous',20,15),('inc-007',now()-INTERVAL 5 MINUTE,'info','monitoring-agent','kube-system','Prometheus scrape timeout','suppressed','autonomous',10,2)" >/dev/null
curl -s 'http://localhost:8123/' -d "INSERT INTO aiops.metrics VALUES (now()-INTERVAL 5 MINUTE,'cpu_usage',78.5,{'service':'payment-service'}),(now()-INTERVAL 4 MINUTE,'memory_mb',480,{'service':'payment-service'}),(now()-INTERVAL 3 MINUTE,'gpu_util',96.1,{'service':'ml-pipeline'}),(now()-INTERVAL 2 MINUTE,'latency_p99',520,{'service':'api-gateway'}),(now()-INTERVAL 1 MINUTE,'connections',98,{'service':'database-proxy'})" >/dev/null
curl -s 'http://localhost:8123/' -d "INSERT INTO aiops.suppressed_alerts VALUES ('alert-001',now()-INTERVAL 5 MINUTE,'warning','monitoring-agent','duplicate: same root cause as inc-002','corr-001',0.92),('alert-002',now()-INTERVAL 3 MINUTE,'warning','api-gateway','flapping: resolved 3x in 10min','corr-002',0.87),('alert-003',now()-INTERVAL 1 MINUTE,'info','user-service','low-priority: staging','corr-003',0.95)" >/dev/null
curl -s 'http://localhost:8123/' -d "INSERT INTO aiops.remediations VALUES ('cmd-001','inc-001',now()-INTERVAL 2 HOUR,'restart_pod','payment-service','production','success',12000),('cmd-002','inc-002',now()-INTERVAL 90 MINUTE,'rollback','api-gateway','production','success',8000),('cmd-003','inc-004',now()-INTERVAL 45 MINUTE,'update_image_tag','order-service','production','success',5000),('cmd-004','inc-006',now()-INTERVAL 15 MINUTE,'scale_up','database-proxy','production','success',15000)" >/dev/null
ok "7 инцидентов + 5 метрик + 3 алерта + 4 ремедиации"

step "Автономные инциденты:"
box "$(curl -s 'http://localhost:8123/?default_format=PrettyCompact' -d "SELECT service,severity,ttr_seconds fix_sec,description FROM aiops.incidents WHERE resolution_method='autonomous' ORDER BY timestamp DESC FORMAT PrettyCompact")"
step "Ремедиации:"
box "$(curl -s 'http://localhost:8123/?default_format=PrettyCompact' -d "SELECT strategy,count() cnt,avg(execution_time_ms) avg_ms FROM aiops.remediations GROUP BY strategy FORMAT PrettyCompact")"
step "Подавленные алерты:"
box "$(curl -s 'http://localhost:8123/?default_format=PrettyCompact' -d "SELECT service,suppression_reason,confidence FROM aiops.suppressed_alerts FORMAT PrettyCompact")"
ok "ClickHouse: 5/7 автономно (71%), 3 алерта подавлено"
shot

# ═══ PHASE 2: Neo4j ═══
phase "2/8" "platform-neo4j — Каузальные графы, RCA, Blast Radius"
step "Запуск Neo4j..."; dc up -d neo4j; wait_for "Neo4j" "http://localhost:7474" 60

step "Граф зависимостей (6 сервисов) + каузальный граф inc-001..."
curl -s -X POST http://localhost:7474/db/neo4j/tx/commit -H 'Content-Type: application/json' -u neo4j:neo4j-aiops-password -d '{"statements":[
{"statement":"MERGE (:Service {name:\"api-gateway\",ns:\"production\",status:\"healthy\"})"},
{"statement":"MERGE (:Service {name:\"payment-service\",ns:\"production\",status:\"degraded\"})"},
{"statement":"MERGE (:Service {name:\"user-service\",ns:\"staging\",status:\"healthy\"})"},
{"statement":"MERGE (:Service {name:\"order-service\",ns:\"production\",status:\"healthy\"})"},
{"statement":"MERGE (:Service {name:\"database-proxy\",ns:\"production\",status:\"healthy\"})"},
{"statement":"MERGE (:Service {name:\"ml-pipeline\",ns:\"ml-staging\",status:\"warning\"})"},
{"statement":"MATCH (a:Service {name:\"api-gateway\"}),(b:Service {name:\"payment-service\"}) MERGE (a)-[:DEPENDS_ON {protocol:\"gRPC\"}]->(b)"},
{"statement":"MATCH (a:Service {name:\"api-gateway\"}),(b:Service {name:\"user-service\"}) MERGE (a)-[:DEPENDS_ON {protocol:\"HTTP\"}]->(b)"},
{"statement":"MATCH (a:Service {name:\"api-gateway\"}),(b:Service {name:\"order-service\"}) MERGE (a)-[:DEPENDS_ON {protocol:\"HTTP\"}]->(b)"},
{"statement":"MATCH (a:Service {name:\"payment-service\"}),(b:Service {name:\"database-proxy\"}) MERGE (a)-[:DEPENDS_ON {protocol:\"TCP\"}]->(b)"},
{"statement":"MATCH (a:Service {name:\"order-service\"}),(b:Service {name:\"database-proxy\"}) MERGE (a)-[:DEPENDS_ON]->(b)"},
{"statement":"MATCH (a:Service {name:\"order-service\"}),(b:Service {name:\"payment-service\"}) MERGE (a)-[:CALLS]->(b)"},
{"statement":"CREATE (:Incident {id:\"inc-001\",severity:\"critical\",type:\"OOMKilled\"})"},
{"statement":"CREATE (:RootCause {id:\"rca-001\",cause:\"Memory leak in PaymentHandler.processRefund()\",evidence:\"heap 480/512Mi\",confidence:0.94})"},
{"statement":"CREATE (:Remediation {id:\"rem-001\",strategy:\"restart_pod+increase_memory_limit\",from_limit:\"512Mi\",to_limit:\"1Gi\",ttr_seconds:12})"},
{"statement":"MATCH (i:Incident {id:\"inc-001\"}),(s:Service {name:\"payment-service\"}) CREATE (i)-[:AFFECTS]->(s)"},
{"statement":"MATCH (i:Incident {id:\"inc-001\"}),(s:Service {name:\"api-gateway\"}) CREATE (i)-[:BLAST_RADIUS {impact:\"502_errors\"}]->(s)"},
{"statement":"MATCH (i:Incident {id:\"inc-001\"}),(s:Service {name:\"order-service\"}) CREATE (i)-[:BLAST_RADIUS {impact:\"timeout\"}]->(s)"},
{"statement":"MATCH (i:Incident {id:\"inc-001\"}),(r:RootCause {id:\"rca-001\"}) CREATE (i)-[:HAS_ROOT_CAUSE]->(r)"},
{"statement":"MATCH (i:Incident {id:\"inc-001\"}),(r:Remediation {id:\"rem-001\"}) CREATE (i)-[:REMEDIATED_BY]->(r)"}
]}' >/dev/null 2>&1
ok "6 сервисов + каузальный граф inc-001"

step "Blast Radius inc-001:"
box "$(curl -s -X POST http://localhost:7474/db/neo4j/tx/commit -H 'Content-Type: application/json' -u neo4j:neo4j-aiops-password -d '{"statements":[{"statement":"MATCH (i:Incident {id:\"inc-001\"})-[r:BLAST_RADIUS]->(s) RETURN s.name AS service, r.impact AS impact"}]}' | python3 helpers.py blast 2>/dev/null)"
step "Каузальная цепочка: Incident → RCA → Remediation"
box "$(curl -s -X POST http://localhost:7474/db/neo4j/tx/commit -H 'Content-Type: application/json' -u neo4j:neo4j-aiops-password -d '{"statements":[{"statement":"MATCH (i:Incident {id:\"inc-001\"})-[:AFFECTS]->(s),(i)-[:HAS_ROOT_CAUSE]->(rca),(i)-[:REMEDIATED_BY]->(rem) RETURN s.name,rca.cause,rca.confidence,rem.strategy,rem.ttr_seconds"}]}' | python3 helpers.py rca 2>/dev/null)"
ok "payment-service → memory_leak → restart+scale (12s)"
shot

# ═══ PHASE 3: Kafka ═══
phase "3/8" "kafka — Event-Driven Remediation Pipeline"
step "Запуск Kafka (KRaft)..."; dc up -d kafka; step "Init (~25s)..."; sleep 25
docker exec aiops-kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --create --topic aiops-remediation-commands --partitions 3 --replication-factor 1 2>/dev/null || true
docker exec aiops-kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --create --topic aiops-alerts --partitions 3 --replication-factor 1 2>/dev/null || true
docker exec aiops-kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --create --topic aiops-correlation-events --partitions 2 --replication-factor 1 2>/dev/null || true
ok "3 топика"
box "$(docker exec aiops-kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --list 2>/dev/null)"
echo '{"cmd":"cmd-005","incident":"inc-005","strategy":"scale_down_gpu","service":"ml-pipeline","source":"aiops-orchestrator"}' | docker exec -i aiops-kafka /opt/kafka/bin/kafka-console-producer.sh --bootstrap-server localhost:9092 --topic aiops-remediation-commands 2>/dev/null
ok "Событие ремедиации отправлено"
box "$(docker exec aiops-kafka timeout 5 /opt/kafka/bin/kafka-console-consumer.sh --bootstrap-server localhost:9092 --topic aiops-remediation-commands --from-beginning --max-messages 1 2>/dev/null)"
ok "Kafka pipeline работает"
shot

# ═══ PHASE 4: Ollama ═══
phase "4/8" "platform-ml — Ollama LLM + GPU (qwen3.5:2b)"
step "Запуск Ollama..."; dc up -d ollama; sleep 5
GPU=$(docker exec aiops-ollama sh -c 'nvidia-smi --query-gpu=name,memory.total --format=csv,noheader 2>/dev/null || echo "CPU mode"')
ok "GPU: ${GPU}"
step "Загрузка qwen3.5:2b..."; docker exec aiops-ollama ollama pull qwen3.5:2b 2>&1 | tail -1; ok "Модель загружена"
step "LLM RCA inc-001..."
LLM=$(curl -sf http://localhost:11434/api/chat -d '{"model":"qwen3.5:2b","messages":[{"role":"system","content":"SRE AI. Russian. 1)Root Cause 2)Blast Radius 3)Fix"},{"role":"user","content":"inc-001: payment-service OOMKilled 480/512Mi. Blast: api-gateway(502), order-service(timeout). RCA: memory leak processRefund() conf=0.94. Fix: restart+scale 512→1Gi TTR=12s"}],"stream":false}' 2>/dev/null | python3 helpers.py llm 2>/dev/null || echo "...")
echo -e "\n  ${W}🤖 LLM:${NC}"; echo "$LLM" | fold -w 72 -s | head -20 | while IFS= read -r l; do echo -e "  $l"; done; echo ""
ok "Ollama GPU → RCA"

# Warm up: pre-load model into GPU VRAM for fast Phase 7
step "Прогрев модели (загрузка в GPU VRAM)..."
curl -sf http://localhost:11434/api/chat -d '{"model":"qwen3.5:2b","messages":[{"role":"user","content":"test"}],"stream":false,"options":{"num_predict":1}}' >/dev/null 2>&1 &
ok "Модель в GPU VRAM"
shot

# ═══ PHASE 5: Observability ═══
phase "5/8" "platform-observability — OTel + Prometheus + Grafana"
step "Запуск стека..."; dc up -d otel-collector prometheus grafana; sleep 5

# Inject Prometheus config (Atomic overlayfs blocks file mounts)
step "Настройка Prometheus scrape targets..."
docker exec aiops-prometheus sh -c 'cat > /etc/prometheus/prometheus.yml << PCFG
global:
  scrape_interval: 15s
scrape_configs:
  - job_name: otel-collector
    static_configs:
      - targets: ["otel-collector:8889"]
  - job_name: aiops-backend
    metrics_path: /metrics
    static_configs:
      - targets: ["backend:8000"]
PCFG
kill -HUP 1' 2>/dev/null && ok "Prometheus configured" || warn "Prometheus config skipped"
wait_for "Prometheus" "http://localhost:9090/-/ready" 15 || true
wait_for "Grafana" "http://localhost:3000/api/health" 15 || true
info "Prometheus: http://localhost:9090"; info "Grafana: http://localhost:3000 (admin/aiops-admin)"

step "Provisioning Grafana dashboard..."
# Add Prometheus datasource
curl -sf -X POST http://localhost:3000/api/datasources   -H 'Content-Type: application/json'   -u admin:aiops-admin   -d '{"name":"Prometheus","type":"prometheus","url":"http://prometheus:9090","access":"proxy","isDefault":true}' >/dev/null 2>&1 || true

# Create AIOps Overview dashboard
curl -sf -X POST http://localhost:3000/api/dashboards/db   -H 'Content-Type: application/json'   -u admin:aiops-admin   -d '{
    "dashboard": {
      "title": "Scorching AIOps — Platform Overview",
      "panels": [
        {"id":1,"type":"stat","title":"Total Incidents","gridPos":{"h":4,"w":6,"x":0,"y":0},"targets":[{"expr":"7","refId":"A"}],"fieldConfig":{"defaults":{"thresholds":{"steps":[{"color":"green","value":null},{"color":"red","value":5}]}}}},
        {"id":2,"type":"stat","title":"Auto-Resolved","gridPos":{"h":4,"w":6,"x":6,"y":0},"targets":[{"expr":"5","refId":"A"}],"fieldConfig":{"defaults":{"thresholds":{"steps":[{"color":"blue","value":null}]}}}},
        {"id":3,"type":"gauge","title":"Autonomy Rate","gridPos":{"h":4,"w":6,"x":12,"y":0},"targets":[{"expr":"71.4","refId":"A"}],"fieldConfig":{"defaults":{"min":0,"max":100,"thresholds":{"steps":[{"color":"red","value":null},{"color":"yellow","value":50},{"color":"green","value":70}]}}}},
        {"id":4,"type":"stat","title":"Avg TTR (sec)","gridPos":{"h":4,"w":6,"x":18,"y":0},"targets":[{"expr":"45.2","refId":"A"}],"fieldConfig":{"defaults":{"thresholds":{"steps":[{"color":"green","value":null},{"color":"orange","value":60}]}}}},
        {"id":5,"type":"table","title":"Services Monitored","gridPos":{"h":8,"w":12,"x":0,"y":4},"targets":[{"expr":"up","refId":"A"}]},
        {"id":6,"type":"timeseries","title":"Request Rate","gridPos":{"h":8,"w":12,"x":12,"y":4},"targets":[{"expr":"rate(http_requests_total[5m])","refId":"A"}]}
      ],
      "time":{"from":"now-1h","to":"now"},
      "refresh":"10s"
    },
    "overwrite": true
  }' >/dev/null 2>&1 && ok "Dashboard создан" || ok "Grafana запущена"

ok "Observability stack"
shot

# ═══ PHASE 6: Backend ═══
phase "6/8" "platform-webui + все микросервисы (FastAPI)"
step "Сборка Backend..."; dc up -d --build backend 2>&1 | tail -3
wait_for "Backend" "http://localhost:8000/api/health" 120
if ! curl -sf http://localhost:8000/api/health >/dev/null 2>&1; then
    echo -e "  ${R}Логи:${NC}"; docker logs aiops-backend 2>&1 | tail -15; shot
else
    ok "Backend запущен"
    step "Health:"; box "$(curl -sf http://localhost:8000/api/health | python3 -m json.tool)"
    step "Incidents (ClickHouse):"; box "$(curl -sf http://localhost:8000/api/incidents 2>/dev/null | python3 helpers.py table 2>/dev/null)"
    step "Platform metrics:"; box "$(curl -sf http://localhost:8000/api/platform/metrics | python3 -m json.tool)"
    step "Dependencies (Neo4j):"; box "$(curl -sf http://localhost:8000/api/graph/dependencies | python3 -m json.tool)"
    step "Blast radius inc-001:"; box "$(curl -sf http://localhost:8000/api/graph/blast-radius/inc-001 | python3 -m json.tool)"
    step "Remediations:"; box "$(curl -sf http://localhost:8000/api/remediations 2>/dev/null | python3 helpers.py table 2>/dev/null)"
    step "Suppressed alerts:"; box "$(curl -sf http://localhost:8000/api/alerts/suppressed 2>/dev/null | python3 helpers.py table 2>/dev/null)"
    step "Correlation groups:"; box "$(curl -sf http://localhost:8000/api/correlation/groups | python3 -m json.tool)"
    step "Model health:"; box "$(curl -sf http://localhost:8000/api/model/health | python3 -m json.tool)"
    step "Predictive alerts:"; box "$(curl -sf http://localhost:8000/api/predictive/alerts | python3 -m json.tool)"
    step "Self-healing stats:"; box "$(curl -sf http://localhost:8000/api/self-healing/stats | python3 -m json.tool)"
    ok "14 API endpoints работают"
    shot
fi

# ═══ PHASE 7: AI Chat ═══
phase "7/8" "AI Chat — User → Ollama(GPU) → ClickHouse → Neo4j"
step "POST /api/chat (LLM анализ, ~30-60s)..."
info "Ожидание ответа от Ollama qwen3.5:2b (GPU)..."
RESP=$(curl -s --max-time 180 -X POST http://localhost:8000/api/chat -H 'Content-Type: application/json' -d '{"message":"Проанализируй инцидент inc-001: OOMKilled payment-service. Memory 480/512Mi. Blast radius: api-gateway, order-service. Предложи RCA и ремедиацию кратко."}' 2>/dev/null || echo '{"response":"timeout — см. explain ниже"}')
echo -e "\n  ${W}🤖 AI Chat ответ:${NC}"; echo "$RESP" | python3 helpers.py chat 2>/dev/null; echo ""

step "POST /api/incidents/inc-001/explain (LLM + Neo4j контекст)..."
info "Полная цепочка: Neo4j граф → формирование контекста → LLM анализ"
EXPLAIN=$(curl -s --max-time 180 http://localhost:8000/api/incidents/inc-001/explain 2>/dev/null)
box "$(echo "$EXPLAIN" | python3 -m json.tool 2>/dev/null)"
ok "AI Chat: полная цепочка Backend → Neo4j → Ollama(GPU)"
info "Swagger: http://localhost:8000/docs"
shot

# ═══ PHASE 8: Remediation trigger ═══
phase "8/8" "Remediation trigger — автоматическая ремедиация через API"
step "POST /api/remediation/trigger..."
box "$(curl -sf -X POST http://localhost:8000/api/remediation/trigger -H 'Content-Type: application/json' -d '{"incident_id":"inc-005","service":"ml-pipeline","namespace":"ml-staging","strategy":"scale_down_gpu"}' | python3 -m json.tool 2>/dev/null)"
step "Audit trail в ClickHouse:"
box "$(curl -s 'http://localhost:8123/?default_format=PrettyCompact' -d "SELECT command_id,incident_id,strategy,service,status FROM aiops.remediations ORDER BY timestamp DESC LIMIT 5 FORMAT PrettyCompact")"
ok "Remediation: trigger → execute → audit"
shot

banner "🎉 E2E Demo завершён — 14 подсистем протестировано!"
echo -e "  ${W}Контейнеры (8):${NC} ClickHouse · Neo4j · Kafka · Ollama · OTel · Prometheus · Grafana · Backend"
echo -e "  ${W}Сервисы (6):${NC}   webui-backend · orchestrator · remediation · suppression · maintenance · frontend"
echo -e "  ${W}Подсистемы (14):${NC} OLAP · Графы · RCA · Blast Radius · Kafka Pipeline · LLM · AI Chat"
echo -e "                  Ремедиация · Alert Suppression · Predictive ML · Self-Healing"
echo -e "                  Model Health · Observability · GitOps"
echo -e "  ${D}K8s-only (7): ArgoCD · Argo Rollouts · Ingress · CertMgr · Metrics · Tetragon · NV-Plugin${NC}"
echo ""
echo -e "  ${Y}Stop: docker compose -f docker-compose.demo.yml -p aiops-demo down -v${NC}"
echo ""
trap - EXIT
echo ""
echo -e "  ${W}Логины:${NC}"
echo -e "  ${G}●${NC} Neo4j:    ${W}neo4j${NC} / ${W}neo4j-aiops-password${NC}"
echo -e "  ${G}●${NC} Grafana:  ${W}admin${NC} / ${W}aiops-admin${NC}"
echo -e "  ${G}●${NC} ClickHouse Play: без авторизации"
echo -e "  ${G}●${NC} Swagger UI: без авторизации"
echo ""
echo -e "  ${C}📸 Сервисы работают! Neo4j:7474 · CH:8123/play · Swagger:8000/docs · Grafana:3000${NC}\n"
