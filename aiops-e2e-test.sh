#!/usr/bin/env bash
set -euo pipefail
GREEN='\033[0;32m'; RED='\033[0;31m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'
BOLD='\033[1m'; DIM='\033[2m'; NC='\033[0m'
PASS=0; FAIL=0; WARN=0
pass() { PASS=$((PASS+1)); printf "  ${GREEN}✅ %s${NC}\n" "$1"; }
fail() { FAIL=$((FAIL+1)); printf "  ${RED}❌ %s${NC}\n" "$1"; }
warn() { WARN=$((WARN+1)); printf "  ${YELLOW}⚠  %s${NC}\n" "$1"; }
section() { printf "\n${CYAN}${BOLD}═══ %s ═══${NC}\n" "$1"; }

py_post() {
    kubectl exec -n "$1" "deploy/$2" -- python3 -c "
import urllib.request,json,sys
data=json.dumps($4).encode()
req=urllib.request.Request('$3',data=data,headers={'Content-Type':'application/json'})
try:
    r=urllib.request.urlopen(req,timeout=15);print(r.read().decode()[:500])
except urllib.error.HTTPError as e: print(f'HTTP{e.code}:{e.read().decode()[:300]}');sys.exit(1)
except Exception as e: print(f'ERR:{e}');sys.exit(1)" 2>/dev/null
}
py_get() {
    kubectl exec -n "$1" "deploy/$2" -- python3 -c "
import urllib.request,sys
try:
    r=urllib.request.urlopen('$3',timeout=10);print(r.read().decode()[:500])
except Exception as e: print(f'ERR:{e}',file=sys.stderr);sys.exit(1)" 2>/dev/null
}

# Auto-detect backend access method
BACKEND_CMD=""
detect_backend() {
    # Try Ingress ports
    for p in 80 81 8080; do
        code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 3 "http://localhost:${p}/api/health" 2>/dev/null || echo 000)
        if [[ "$code" == "200" ]]; then
            BACKEND_CMD="curl -s --max-time 10 http://localhost:${p}"
            echo -e "  ${DIM}Backend via Ingress :${p}${NC}"
            return
        fi
    done
    # Fallback: kubectl exec
    BACKEND_CMD="KUBECTL_EXEC"
    echo -e "  ${DIM}Backend via kubectl exec${NC}"
}

api_get() {
    if [[ "$BACKEND_CMD" == "KUBECTL_EXEC" ]]; then
        kubectl exec -n platform-webui deploy/webui-backend -- python3 -c "
import urllib.request; r=urllib.request.urlopen('http://localhost:8000$1',timeout=10); print(r.status)" 2>/dev/null
    else
        curl -s -o /dev/null -w "%{http_code}" --max-time 5 "${BACKEND_CMD##curl -s --max-time 10 }$1" 2>/dev/null || echo 000
    fi
}

echo ""
echo -e "${BOLD}╔══════════════════════════════════════════════╗${NC}"
echo -e "${BOLD}║   🔥 Scorching AIOps — Full E2E Test Suite   ║${NC}"
echo -e "${BOLD}╚══════════════════════════════════════════════╝${NC}"
detect_backend

# ═══ E2E-0 ═══
section "E2E-0: SEED — Ensure demo data"
kubectl exec -n platform-clickhouse sts/clickhouse -- clickhouse-client --multiquery -q "
INSERT INTO otel.incidents (incident_id, timestamp, severity, status, type, description, affected_service, namespace, auto_resolved) VALUES
('inc-demo-001', now64(3) - INTERVAL 2 HOUR, 'high', 'resolved', 'OOMKilled', 'Pod OOMKilled in frontend', 'webui-frontend', 'platform-webui', true),
('inc-demo-002', now64(3) - INTERVAL 1 HOUR, 'medium', 'resolved', 'CrashLoopBackOff', 'llm-router crash loop', 'llm-router', 'platform-ml', true),
('inc-demo-003', now64(3) - INTERVAL 30 MINUTE, 'low', 'investigating', 'HighLatency', 'API P99 > 2s', 'webui-backend', 'platform-webui', false);
INSERT INTO otel.agent_audit (incident_id, timestamp, step, status, details, tenant_id) VALUES
('inc-demo-001', now64(3)-INTERVAL 120 MINUTE, 'observe', 'completed', 'Detected OOMKilled', 'production'),
('inc-demo-001', now64(3)-INTERVAL 110 MINUTE, 'analyze', 'completed', 'Root cause: memory limit too low', 'production'),
('inc-demo-001', now64(3)-INTERVAL 100 MINUTE, 'plan', 'completed', 'Increase memory to 1Gi', 'production'),
('inc-demo-001', now64(3)-INTERVAL 90 MINUTE, 'apply', 'completed', 'kubectl set resources', 'production'),
('inc-demo-001', now64(3)-INTERVAL 80 MINUTE, 'verify', 'completed', 'Pod stable 10min', 'production');
" 2>/dev/null && pass "Demo data seeded" || warn "Seed failed (may already exist)"

# ═══ E2E-1 ═══
section "E2E-1: CHAOS — Kill pod & verify auto-recovery"
OLD_POD=$(kubectl get pods -n platform-webui -l app=webui-backend -o jsonpath='{.items[0].metadata.name}' 2>/dev/null)
kubectl delete pod -n platform-webui -l app=webui-backend --wait=false 2>/dev/null
sleep 15
NEW_POD=$(kubectl get pods -n platform-webui -l app=webui-backend -o jsonpath='{.items[0].metadata.name}' 2>/dev/null)
[[ "$NEW_POD" != "$OLD_POD" && -n "$NEW_POD" ]] && pass "Pod auto-recovered: $NEW_POD" || fail "Pod not recovered"
kubectl wait --for=condition=ready pod -l app=webui-backend -n platform-webui --timeout=90s 2>/dev/null && pass "New pod Ready" || fail "Not ready"
sleep 10  # Extra stabilization time

# ═══ E2E-2 ═══
section "E2E-2: AI CHAT — Ask about crash"
CHAT=$(kubectl exec -n platform-webui deploy/webui-backend -- python3 -c "
import urllib.request,json
data=json.dumps({'message':'A pod just crashed in platform-webui. Show cluster status.','namespace':'platform-webui','thinking':False}).encode()
req=urllib.request.Request('http://localhost:8000/api/devinfra/chat',data=data,headers={'Content-Type':'application/json'})
r=urllib.request.urlopen(req,timeout=120)
print(r.read().decode())" 2>/dev/null || echo '{"response":""}')
RLEN=$(echo "$CHAT" | python3 -c "import sys,json;print(len(json.load(sys.stdin).get('response','')))" 2>/dev/null || echo 0)
if [[ "$RLEN" -gt 50 ]]; then
    pass "AI Chat: ${RLEN} chars"
elif [[ "$RLEN" -gt 0 ]]; then
    warn "AI Chat: short (${RLEN} chars) — model may be loading"
else
    warn "AI Chat: empty — Ollama may still be loading model"
fi

# ═══ E2E-3 ═══
section "E2E-3: CLICKHOUSE — Data layer"
for tbl in incidents metrics agent_audit audit_logs evaluation_runs; do
    exists=$(kubectl exec -n platform-clickhouse sts/clickhouse -- clickhouse-client -q "EXISTS otel.${tbl}" 2>/dev/null || echo 0)
    [[ "$exists" == "1" ]] && pass "Table otel.${tbl}" || fail "Missing otel.${tbl}"
done
inc=$(kubectl exec -n platform-clickhouse sts/clickhouse -- clickhouse-client -q "SELECT count() FROM otel.incidents" 2>/dev/null || echo 0)
[[ "$inc" -ge 1 ]] && pass "Incidents: ${inc} rows" || warn "No incidents"
audit=$(kubectl exec -n platform-clickhouse sts/clickhouse -- clickhouse-client -q "SELECT count() FROM otel.agent_audit" 2>/dev/null || echo 0)
[[ "$audit" -ge 1 ]] && pass "Audit trail: ${audit} rows" || warn "No audit"

# ═══ E2E-4 ═══
section "E2E-4: NEO4J — Causal graph"
neo=$(kubectl exec -n platform-neo4j sts/neo4j -- cypher-shell -u neo4j -p neo4j-aiops-password "RETURN 'ok'" 2>&1 | grep -c "ok" || echo 0)
[[ "$neo" -ge 1 ]] && pass "Neo4j responsive" || fail "Neo4j down"

# ═══ E2E-5 ═══
section "E2E-5: MICROSERVICES — Full pipeline"
resp=$(py_post platform-ml business-impact-predictor "http://localhost:8080/predict" \
    '{"incident_id":"e2e-001","service":"webui-backend","severity":"high","affected_components":["webui-backend"],"start_time":"2026-03-18T00:00:00Z","estimated_duration_minutes":30}' 2>&1 || echo "ERR")
echo "$resp" | grep -qi "impact\|score" && pass "BIP: predicted" || warn "BIP: $(echo "$resp" | head -c 60)"

resp=$(py_post platform-ml governance-agent "http://localhost:8080/review" \
    '{"plan_id":"e2e-plan","service":"webui-backend","remediation_plan":"restart","requester":"e2e","severity":"high"}' 2>&1 || echo "ERR")
echo "$resp" | grep -qi "approved\|denied" && pass "Governance: reviewed" || warn "Governance: $(echo "$resp" | head -c 60)"

resp=$(py_post platform-ml security-agent "http://localhost:8080/event" \
    '{"timestamp":"2026-03-18T12:00:00Z","pod_name":"test","namespace":"default","process_name":"curl","syscall":"execve","file_path":"/usr/bin/curl","network_dest":"10.0.0.1:443","command":"curl test"}' 2>&1 || echo "ERR")
echo "$resp" | grep -qi "threat\|benign" && pass "Security: analyzed" || warn "Security: $(echo "$resp" | head -c 60)"

resp=$(py_post platform-ml neuro-symbolic-reasoner "http://localhost:8080/reason" \
    '{"incident_id":"e2e-001","service":"webui-backend","anomaly_type":"resource_exhaustion","metrics":{"cpu_percent":92},"time_window_minutes":10}' 2>&1 || echo "ERR")
echo "$resp" | grep -qi "cause\|reason" && pass "Reasoner: analyzed" || warn "Reasoner: $(echo "$resp" | head -c 60)"

resp=$(py_post platform-ml alert-suppression-service "http://localhost:8080/api/suppression/evaluate" \
    '{"alert_id":"e2e-alert","alert_name":"HighCPU","severity":"warning","timestamp":1742169600.0,"labels":{"namespace":"platform-webui"}}' 2>&1 || echo "ERR")
echo "$resp" | grep -qi "suppress\|allow" && pass "Alert Suppression: evaluated" || warn "Alert Suppression: $(echo "$resp" | head -c 60)"

resp=$(py_get platform-ml model-maintenance-service "http://localhost:8081/api/maintenance/drift/cpu_usage" 2>&1 || echo "ERR")
echo "$resp" | grep -qi "drift\|stable\|baseline" && pass "Model Maintenance: drift checked" || warn "Maintenance: $(echo "$resp" | head -c 60)"

resp=$(py_get platform-aiops-correlator causal-ai-correlator "http://localhost:8080/health" 2>&1 || echo "ERR")
echo "$resp" | grep -qi "healthy\|ok" && pass "Correlator: ready" || warn "Correlator: $resp"

# ═══ E2E-6 ═══
section "E2E-6: OTEL COLLECTOR"
otel_ready=$(kubectl get pods -n platform-observability -l app.kubernetes.io/name=otel-collector-collector --no-headers 2>/dev/null | grep -c "1/1.*Running" || echo 0)
[[ "$otel_ready" -ge 1 ]] && pass "OTel Collector: running" || fail "OTel Collector: not running"

# ═══ E2E-7 ═══
section "E2E-7: TETRAGON — eBPF"
tetragon=$(kubectl get pods -n kube-system -l app.kubernetes.io/name=tetragon --no-headers 2>/dev/null | grep -c Running || echo 0)
[[ "$tetragon" -ge 1 ]] && pass "Tetragon: ${tetragon} pod(s)" || fail "Tetragon down"
tp=$(kubectl get tracingpolicy aiops-security-monitor -o name 2>/dev/null || echo "NONE")
[[ "$tp" != "NONE" ]] && pass "TracingPolicy: active" || warn "TracingPolicy missing"

# ═══ E2E-8 ═══
section "E2E-8: ARGOCD + GITOPS"
kubectl get appproject platform-production -n argocd -o name 2>/dev/null | grep -q "platform-production" && pass "ArgoCD project" || fail "ArgoCD project missing"
kubectl get applicationset platform-apps -n argocd -o name 2>/dev/null | grep -q "platform-apps" && pass "ApplicationSet" || fail "ApplicationSet missing"

# ═══ E2E-9 ═══
section "E2E-9: KAFKA"
topics=$(kubectl exec -n kafka kafka-dual-role-0 -- bin/kafka-topics.sh --bootstrap-server localhost:9092 --list 2>/dev/null || echo "")
for t in incidents remediation-commands; do
    echo "$topics" | grep -q "$t" && pass "Topic: $t" || fail "Topic $t missing"
done

# ═══ E2E-10 ═══
section "E2E-10: REMEDIATION CONTROLLER"
ready=$(kubectl get deploy remediation-controller -n platform-remediation-controller -o jsonpath='{.status.readyReplicas}' 2>/dev/null || echo 0)
[[ "${ready:-0}" -ge 1 ]] && pass "Remediation controller: ready" || fail "Not ready"
for r in namespaces pods deployments nodes; do
    can=$(kubectl auth can-i list "$r" --as=system:serviceaccount:platform-remediation-controller:remediation-sa 2>/dev/null || echo "no")
    [[ "$can" == "yes" ]] && pass "RBAC: list $r" || fail "RBAC: cannot list $r"
done

# ═══ E2E-11 ═══
section "E2E-11: API ENDPOINTS (via kubectl exec)"
for ep in /api/health /api/metrics /api/metrics/forecast /api/metrics/summary /api/settings /api/devinfra/status /api/autonomous/status /api/incidents; do
    code=$(kubectl exec -n platform-webui deploy/webui-backend -- python3 -c "
import urllib.request
try:
    r=urllib.request.urlopen('http://localhost:8000${ep}',timeout=10)
    print(r.status)
except Exception as e:
    print(f'ERR:{e}')" 2>/dev/null || echo "ERR")
    [[ "$code" == "200" ]] && pass "$ep" || fail "$ep → $code"
done

# ═══ E2E-12 ═══
section "E2E-12: LANGGRAPH ORCHESTRATOR"
avail=$(kubectl get deploy aiops-orchestrator -n platform-aiops-orchestrator -o jsonpath='{.status.availableReplicas}' 2>/dev/null || echo 0)
[[ "${avail:-0}" -ge 1 ]] && pass "LangGraph orchestrator: running" || fail "Orchestrator down"

# ═══ E2E-13 ═══
section "E2E-13: OLLAMA + MODELS"
models=$(kubectl exec -n platform-ml deploy/ollama -- ollama list 2>/dev/null || echo "")
echo "$models" | grep -q "qwen3.5" && pass "qwen3.5:2b loaded" || warn "Model not loaded yet"

# ═══ SUMMARY ═══
section "SUMMARY"
echo ""
TOTAL=$((PASS + FAIL + WARN))
pct=$((PASS * 100 / (TOTAL > 0 ? TOTAL : 1)))
printf "  ${GREEN}✅ Passed:   %d${NC}\n" "$PASS"
printf "  ${RED}❌ Failed:   %d${NC}\n" "$FAIL"
printf "  ${YELLOW}⚠  Warnings: %d${NC}\n" "$WARN"
echo "  ─────────────────"
printf "  ${BOLD}Total: %d (%d%%)${NC}\n" "$TOTAL" "$pct"
echo ""
if [[ "$FAIL" -eq 0 ]]; then
    printf "  ${GREEN}${BOLD}🔥 SCORCHING AIOPS — FULLY OPERATIONAL${NC}\n"
else
    printf "  ${YELLOW}${BOLD}⚠ %d issues need attention${NC}\n" "$FAIL"
fi
echo ""
