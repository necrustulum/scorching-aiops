#!/usr/bin/env bash
# =============================================================================
# aiops-verify.sh — AIOps Platform verification
# =============================================================================
set -euo pipefail

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; NC='\033[0m'
PASS=0; FAIL=0; WARN=0
pass() { PASS=$((PASS + 1)); echo -e "  ${GREEN}✅ $1${NC}"; }
fail() { FAIL=$((FAIL + 1)); echo -e "  ${RED}❌ $1${NC}"; }
warn() { WARN=$((WARN + 1)); echo -e "  ${YELLOW}⚠️  $1${NC}"; }
section() { echo -e "\n${CYAN}═══ $1 ═══${NC}"; }

section "1. Cluster"
if kubectl cluster-info &>/dev/null; then pass "Reachable"; else fail "Unreachable"; exit 1; fi

section "2. Pods"
total=$(kubectl get pods -A --no-headers 2>/dev/null | grep -cv "Completed" | tr -d '[:space:]')
errors=$(kubectl get pods -A --no-headers 2>/dev/null | grep -cE "Error|CrashLoop|ImagePull" | tr -d '[:space:]' || echo 0)
not_ready=$(kubectl get pods -A --no-headers 2>/dev/null | grep -v "Completed" | grep -c "0/" | tr -d '[:space:]' || echo 0)
echo -e "  Total: ${total} | Errors: ${errors} | NotReady: ${not_ready}"
if [[ "$errors" -eq 0 ]] && [[ "$not_ready" -eq 0 ]]; then pass "All healthy"
else
    [[ "$errors" -gt 0 ]] && { fail "${errors} error pods"; kubectl get pods -A --no-headers | grep -E "Error|CrashLoop" | awk '{printf "       %s/%s %s\n",$1,$2,$4}'; } || true
    [[ "$not_ready" -gt 0 ]] && { warn "${not_ready} not ready"; } || true
fi

section "3. Deployments"
chk() {
    local r; r=$(kubectl get "$3" "$2" -n "$1" --no-headers 2>/dev/null | awk '{print $2}' || echo "?")
    [[ "$r" == "1/1" ]] || [[ "$r" == "2/2" ]] && pass "$1/$2" || fail "$1/$2: $r"
}
chk platform-neo4j neo4j sts; chk platform-clickhouse clickhouse sts
for d in kafka:strimzi-cluster-operator platform-webui:webui-backend platform-webui:webui-frontend \
         platform-aiops-orchestrator:aiops-orchestrator platform-remediation-controller:remediation-controller \
         platform-aiops-correlator:causal-ai-correlator platform-ml:llm-router platform-ml:governance-agent \
         platform-ml:security-agent platform-ml:business-impact-predictor platform-ml:neuro-symbolic-reasoner \
         platform-ml:alert-suppression-service platform-ml:model-maintenance-service platform-ml:ollama \
         platform-observability:prometheus-server platform-observability:grafana argocd:argocd-server; do
    chk "${d%%:*}" "${d##*:}" deploy
done

section "4. Neo4j Auth"
PW="${NEO4J_PASSWORD:-neo4j-aiops-password}"
neo4j_out=$(kubectl exec -n platform-neo4j sts/neo4j -- cypher-shell -u neo4j -p "$PW" "RETURN 'ok'" 2>&1 || true)
echo "$neo4j_out" | grep -q "ok" && pass "Auth works" || fail "Auth failed"

section "5. Backend API (via Ingress)"
for ep in /api/health /api/metrics /api/metrics/forecast /api/settings /api/devinfra/status /api/autonomous/status /api/incidents; do
    code=$(curl -s -o /dev/null -w "%{http_code}" "http://localhost${ep}" 2>/dev/null || echo "000")
    [[ "$code" == "200" ]] && pass "$ep" || fail "$ep ($code)"
done

section "6. Frontend → Backend (route handlers)"
# Check that frontend route handlers can reach backend
fe_log=$(kubectl logs -n platform-webui deploy/webui-frontend --tail=20 2>/dev/null || echo "")
if echo "$fe_log" | grep -q "ENOTFOUND\|aiops-backend-dev"; then
    fail "Frontend still resolving 'aiops-backend-dev'"
    echo "       Fix: kubectl set env deploy/webui-frontend -n platform-webui BACKEND_URL=http://webui-backend.platform-webui.svc.cluster.local:8000 BACKEND_BASE_URL=http://webui-backend.platform-webui.svc.cluster.local:8000"
else
    pass "No DNS errors in frontend logs"
fi
# Verify env vars exist
be_url=$(kubectl exec -n platform-webui deploy/webui-frontend -- printenv BACKEND_BASE_URL 2>/dev/null || echo "MISSING")
[[ "$be_url" == *"webui-backend"* ]] && pass "BACKEND_BASE_URL set" || fail "BACKEND_BASE_URL missing ($be_url)"

section "7. Kafka"
kr=$(kubectl get kafka kafka -n kafka -o jsonpath='{.status.conditions[?(@.type=="Ready")].status}' 2>/dev/null || echo "?")
[[ "$kr" == "True" ]] && pass "Ready" || fail "$kr"

section "8. Ollama"
m=$(kubectl exec -n platform-ml deploy/ollama -- ollama list 2>/dev/null || echo "")
echo "$m" | grep -q "qwen" && pass "Model loaded" || warn "Model not loaded"

section "9. RBAC"
can=$(kubectl auth can-i list namespaces --as=system:serviceaccount:platform-remediation-controller:remediation-sa 2>/dev/null || echo "no")
[[ "$can" == "yes" ]] && pass "remediation-sa: list namespaces" || fail "CANNOT list namespaces"

section "SUMMARY"
echo ""
echo -e "  ${GREEN}✅ Passed: ${PASS}${NC}"
echo -e "  ${YELLOW}⚠️  Warnings: ${WARN}${NC}"
echo -e "  ${RED}❌ Failed: ${FAIL}${NC}"
echo ""
if [[ "$FAIL" -eq 0 ]]; then
    echo -e "  ${GREEN}🎉 Platform fully operational!${NC}"
    echo "  Open: http://localhost"
    exit 0
elif [[ "$FAIL" -le 2 ]]; then echo -e "  ${YELLOW}⚠ Mostly healthy, ${FAIL} issue(s)${NC}"; exit 1
else echo -e "  ${RED}💥 ${FAIL} failures${NC}"; exit 2; fi
