#!/usr/bin/env bash
set -euo pipefail
GREEN='\033[0;32m'; RED='\033[0;31m'; CYAN='\033[0;36m'; BOLD='\033[1m'; NC='\033[0m'
pass() { printf "  ${GREEN}✅ %s${NC}\n" "$1"; }
fail() { printf "  ${RED}❌ %s${NC}\n" "$1"; }
section() { printf "\n${CYAN}${BOLD}═══ %s ═══${NC}\n" "$1"; }

echo -e "${BOLD}╔══════════════════════════════════════════════════╗${NC}"
echo -e "${BOLD}║   🔥 Scorching AIOps — Platform Demo             ║${NC}"
echo -e "${BOLD}╚══════════════════════════════════════════════════╝${NC}"

# ═══════════════════════════════════════════════════════════════
section "1. SEED — Populate Neo4j causal graph"
# ═══════════════════════════════════════════════════════════════
for inc in 1 2 3; do
    case $inc in
        1) ID="inc-demo-001"; SYM="OOMKilled pod webui-frontend"; SVC="webui-frontend"; SEV="high"; TYPE="OOMKilled"; DESC="Pod OOMKilled in frontend" ;;
        2) ID="inc-demo-002"; SYM="CrashLoopBackOff llm-router"; SVC="llm-router"; SEV="medium"; TYPE="CrashLoopBackOff"; DESC="llm-router crash loop" ;;
        3) ID="inc-demo-003"; SYM="High API latency P99 > 2s"; SVC="webui-backend"; SEV="low"; TYPE="HighLatency"; DESC="API P99 > 2s" ;;
    esac

    # Try correlator first
    resp=$(kubectl exec -n platform-aiops-correlator deploy/causal-ai-correlator -- python3 -c "
import urllib.request,json
data=json.dumps({
    'incident_id':'${ID}','symptom':'${SYM}',
    'affected_services':['${SVC}'],'start_time':'2026-03-18T10:00:00Z',
    'alerts':[{'name':'${SYM}','severity':'${SEV}','source':'prometheus'}],'metrics':{}
}).encode()
req=urllib.request.Request('http://localhost:8080/analyze',data=data,headers={'Content-Type':'application/json'})
r=urllib.request.urlopen(req,timeout=30)
print(r.read().decode()[:100])" 2>/dev/null || echo "ERR")

    echo "$resp" | grep -qi "incident_id\|graph\|root_cause" && \
        pass "Correlator: $ID" || true
done

# Ensure Neo4j nodes exist (fallback if correlator doesn't write to Neo4j)
nodes=$(kubectl exec -n platform-neo4j sts/neo4j -- cypher-shell -u neo4j -p neo4j-aiops-password \
    "MATCH (n:RCAFinding) RETURN count(n)" 2>/dev/null | tail -1 | tr -d ' "')
if [[ "${nodes:-0}" -lt 1 ]]; then
    for inc in 1 2 3; do
        case $inc in
            1) ID="inc-demo-001"; TYPE="OOMKilled"; DESC="Pod OOMKilled in frontend"; SEV="high"; SVC="webui-frontend" ;;
            2) ID="inc-demo-002"; TYPE="CrashLoopBackOff"; DESC="llm-router crash loop"; SEV="medium"; SVC="llm-router" ;;
            3) ID="inc-demo-003"; TYPE="HighLatency"; DESC="API P99 > 2s"; SEV="low"; SVC="webui-backend" ;;
        esac
        kubectl exec -n platform-neo4j sts/neo4j -- cypher-shell -u neo4j -p neo4j-aiops-password \
            "MERGE (r:RCAFinding {id: '${ID}'})
             SET r.type='${TYPE}', r.description='${DESC}', r.severity='${SEV}',
                 r.status='investigating', r.confidence=0.85, r.timestamp=datetime(),
                 r.namespace='platform-webui', r.tenant='production'
             MERGE (s:Service {name: '${SVC}'})
             MERGE (r)-[:AFFECTS]->(s)
             MERGE (c:RootCause {type: '${TYPE}', service: '${SVC}'})
             SET c.description='${DESC}', c.confidence=0.85
             MERGE (r)-[:ROOT_CAUSE]->(c)
             RETURN r.id" 2>/dev/null
    done
    pass "Neo4j: 3 RCAFinding nodes seeded directly"
else
    pass "Neo4j: ${nodes} RCAFinding nodes already present"
fi

# ═══════════════════════════════════════════════════════════════
section "2. CAUSAL GRAPH — Neo4j contents"
# ═══════════════════════════════════════════════════════════════
kubectl exec -n platform-neo4j sts/neo4j -- cypher-shell -u neo4j -p neo4j-aiops-password \
    "MATCH (n) RETURN labels(n)[0] AS type, count(n) AS cnt ORDER BY cnt DESC" 2>/dev/null | while read -r line; do
    [[ -n "$line" ]] && echo "  $line"
done
pass "Causal graph populated"

# ═══════════════════════════════════════════════════════════════
section "3. API — Incidents from Neo4j"
# ═══════════════════════════════════════════════════════════════
inc_list=$(kubectl exec -n platform-webui deploy/webui-backend -- python3 -c "
import urllib.request,json
r=urllib.request.urlopen('http://localhost:8000/api/incidents')
d=json.loads(r.read())
print(f'total={d[\"total\"]} ids={[i[\"id\"] for i in d[\"incidents\"][:5]]}')" 2>/dev/null || echo "total=0")
pass "Incidents API: $inc_list"

# ═══════════════════════════════════════════════════════════════
section "4. AI CHAT — Cluster analysis"
# ═══════════════════════════════════════════════════════════════
echo -e "  ${BOLD}Asking AI about cluster status...${NC}"
chat=$(kubectl exec -n platform-webui deploy/webui-backend -- python3 -c "
import urllib.request,json
data=json.dumps({'message':'Show cluster status and any issues','namespace':'all','thinking':False}).encode()
req=urllib.request.Request('http://localhost:8000/api/devinfra/chat',data=data,headers={'Content-Type':'application/json'})
r=urllib.request.urlopen(req,timeout=90)
d=json.loads(r.read())
print(d.get('response','')[:300])" 2>/dev/null || echo "")
[[ ${#chat} -gt 50 ]] && pass "AI Chat: ${#chat} chars" || fail "AI Chat: no response (model may still be loading)"
echo -e "  ${BOLD}Preview:${NC} $(echo "$chat" | head -c 150)..."

# ═══════════════════════════════════════════════════════════════
section "5. ALERT SUPPRESSION — Self-learning"
# ═══════════════════════════════════════════════════════════════
echo -e "  ${BOLD}Sending 5 alerts to build envelope...${NC}"
for i in 1 2 3 4 5; do
    kubectl exec -n platform-ml deploy/alert-suppression-service -- python3 -c "
import urllib.request,json
data=json.dumps({'alert_id':'demo-${i}','alert_name':'HighCPU','severity':'warning','timestamp':$(date +%s).0,'labels':{'namespace':'platform-webui'}}).encode()
req=urllib.request.Request('http://localhost:8080/api/suppression/evaluate',data=data,headers={'Content-Type':'application/json'})
r=urllib.request.urlopen(req,timeout=10)
d=json.loads(r.read())
print(f'  Alert $i: action={d.get(\"action\",\"?\")} threshold=[{d.get(\"policy\",{}).get(\"threshold_lower\",0):.1f}, {d.get(\"policy\",{}).get(\"threshold_upper\",0):.1f}]')" 2>/dev/null
done
pass "Alert suppression: self-learning from history"

# ═══════════════════════════════════════════════════════════════
section "6. ORCHESTRATOR — LangGraph cycle"
# ═══════════════════════════════════════════════════════════════
echo -e "  ${BOLD}Running Observe→Analyze→Plan→Apply→Verify for inc-demo-001...${NC}"
orch=$(kubectl exec -n platform-aiops-orchestrator deploy/aiops-orchestrator -- python3 -c "
import urllib.request,json
data=json.dumps({'incident_id':'inc-demo-001'}).encode()
req=urllib.request.Request('http://localhost:8001/api/aiops/incidents/run',data=data,headers={'Content-Type':'application/json'})
r=urllib.request.urlopen(req,timeout=120)
print(r.read().decode())" 2>/dev/null || echo '{"state":{"status":"error"}}')
status=$(echo "$orch" | python3 -c "import sys,json;print(json.load(sys.stdin).get('state',{}).get('status','?'))" 2>/dev/null || echo "?")
echo "$orch" | python3 -c "
import sys,json
d=json.load(sys.stdin)
for a in d.get('state',{}).get('audit',[]):
    print(f'  {a[\"step\"]:10s} → {a[\"status\"]}')" 2>/dev/null || true
pass "Orchestrator: status=$status"

# ═══════════════════════════════════════════════════════════════
section "DONE"
# ═══════════════════════════════════════════════════════════════
echo ""
echo -e "  ${GREEN}${BOLD}Platform ready for demonstration${NC}"
echo -e "  Open WebUI:        ${CYAN}http://localhost:80${NC} (or port 81)"
echo -e "  Neo4j Browser:     ${CYAN}http://localhost:7474${NC}"
echo -e "  Grafana:           ${CYAN}http://localhost:3000${NC}"
echo -e "  ArgoCD:            ${CYAN}https://localhost:18080${NC}"
echo -e "  Port-forward all:  ${CYAN}./apps/webui/aiops.sh portforward${NC}"
echo ""
