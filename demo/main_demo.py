"""
Scorching AIOps — Demo Backend
Simulates all 6 microservices with real infrastructure:
  1. webui-backend      — API endpoints, health, settings
  2. aiops-orchestrator — LLM-powered RCA via Ollama
  3. remediation-ctrl   — remediation history from ClickHouse
  4. alert-suppression  — suppressed alerts, correlation
  5. model-maintenance  — ML model drift monitoring
  6. webui-frontend     — (Next.js, served separately)
"""

import json, logging, os, random, uuid
from datetime import datetime, timedelta
from typing import Optional

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sse_starlette.sse import EventSourceResponse

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("aiops-demo")

app = FastAPI(title="Scorching AIOps Platform", version="5.2.0-demo")
app.add_middleware(CORSMiddleware, allow_origins=["*"],
                   allow_credentials=True, allow_methods=["*"], allow_headers=["*"])

# ── Config ────────────────────────────────────────────────────────────────────
CH   = os.getenv("CLICKHOUSE_URL", "http://localhost:8123")
NEO  = os.getenv("NEO4J_HTTP",    "http://localhost:7474")
BOLT = os.getenv("NEO4J_BOLT",    "bolt://localhost:7687")
NU   = os.getenv("NEO4J_USER",    "neo4j")
NP   = os.getenv("NEO4J_PASSWORD","neo4j-aiops-password")
OLL  = os.getenv("OLLAMA_URL",    "http://localhost:11434")
MDL  = os.getenv("OLLAMA_MODEL",  "qwen3.5:2b")
KFK  = os.getenv("KAFKA_BOOTSTRAP","localhost:9092")

# ── Helpers ───────────────────────────────────────────────────────────────────
async def ch(q: str):
    async with httpx.AsyncClient(timeout=10) as c:
        r = await c.post(CH, content=q)
        r.raise_for_status()
        return r.text

async def neo(cypher: str):
    async with httpx.AsyncClient(timeout=10) as c:
        r = await c.post(f"{NEO}/db/neo4j/tx/commit",
                         json={"statements":[{"statement":cypher}]},
                         auth=(NU, NP))
        return r.json()["results"][0]["data"]

# ═════════════════════════════════════════════════════════════════════════════
#  1. webui-backend: Core API
# ═════════════════════════════════════════════════════════════════════════════
@app.get("/")
def root():
    return {"platform": "Scorching AIOps", "version": "5.2.0", "status": "running"}

@app.get("/api/health")
async def health():
    checks = {}
    try:
        await ch("SELECT 1"); checks["clickhouse"] = "ok"
    except Exception as e:
        checks["clickhouse"] = f"error: {e}"
    try:
        await neo("RETURN 1"); checks["neo4j"] = "ok"
    except Exception as e:
        checks["neo4j"] = f"error: {e}"
    try:
        async with httpx.AsyncClient(timeout=3) as c:
            r = await c.get(f"{OLL}/api/tags")
            n = len(r.json().get("models",[]))
            checks["ollama"] = f"ok ({n} models)"
    except Exception as e:
        checks["ollama"] = f"error: {e}"
    checks["kafka"] = f"configured ({KFK})"
    return {"status": "healthy", "services": checks}

@app.get("/api/settings")
async def settings():
    return {"neo4j_uri": BOLT, "ollama_url": OLL, "model": MDL,
            "clickhouse": CH, "kafka": KFK, "version": "5.2.0",
            "autonomous_enabled": True}

# ── Incidents (ClickHouse) ────────────────────────────────────────────────────
@app.get("/api/incidents")
async def get_incidents(limit: int = 20):
    try:
        r = await ch(f"SELECT * FROM aiops.incidents ORDER BY timestamp DESC LIMIT {limit} FORMAT JSON")
        return json.loads(r)
    except Exception as e:
        return {"data":[], "error": str(e)}

# ── Metrics (ClickHouse) ─────────────────────────────────────────────────────
@app.get("/api/platform/metrics")
async def platform_metrics():
    try:
        t = json.loads(await ch("SELECT count() c FROM aiops.incidents FORMAT JSON"))["data"][0]["c"]
        a = json.loads(await ch("SELECT count() c FROM aiops.incidents WHERE resolution_method='autonomous' FORMAT JSON"))["data"][0]["c"]
        return {"total_incidents": int(t), "auto_resolved": int(a),
                "autonomy_rate": round(int(a)/max(int(t),1)*100,1),
                "avg_ttr_seconds": 45.2, "services_monitored": 6, "active_alerts": 1}
    except Exception as e:
        return {"error": str(e)}

@app.get("/api/metrics/timeseries")
async def metrics_ts(metric: str = "cpu_usage", hours: int = 1):
    try:
        r = await ch(f"SELECT toString(timestamp) t, value, labels FROM aiops.metrics WHERE metric_name='{metric}' ORDER BY timestamp FORMAT JSON")
        return json.loads(r)
    except:
        return {"data":[]}

# ═════════════════════════════════════════════════════════════════════════════
#  2. aiops-orchestrator: Causal graphs, RCA, LLM analysis
# ═════════════════════════════════════════════════════════════════════════════
@app.get("/api/graph/dependencies")
async def graph_deps():
    try:
        rows = await neo("MATCH (a:Service)-[r]->(b:Service) RETURN a.name, type(r), b.name, r.protocol")
        return {"edges":[{"src":r["row"][0],"rel":r["row"][1],"dst":r["row"][2],"proto":r["row"][3]} for r in rows]}
    except Exception as e:
        return {"edges":[], "error": str(e)}

@app.get("/api/graph/blast-radius/{iid}")
async def blast_radius(iid: str):
    try:
        aff = await neo(f"MATCH (i:Incident {{id:'{iid}'}})-[:AFFECTS]->(s) RETURN s.name")
        br  = await neo(f"MATCH (i:Incident {{id:'{iid}'}})-[r:BLAST_RADIUS]->(s) RETURN s.name, r.impact")
        rca = await neo(f"MATCH (i:Incident {{id:'{iid}'}})-[:HAS_ROOT_CAUSE]->(r) RETURN r.cause, r.confidence")
        rem = await neo(f"MATCH (i:Incident {{id:'{iid}'}})-[:REMEDIATED_BY]->(r) RETURN r.strategy, r.ttr_seconds")
        return {
            "incident": iid,
            "root_cause_service": aff[0]["row"][0] if aff else "unknown",
            "blast_radius": [{"service":r["row"][0],"impact":r["row"][1]} for r in br],
            "rca": {"cause":rca[0]["row"][0],"confidence":rca[0]["row"][1]} if rca else None,
            "remediation": {"strategy":rem[0]["row"][0],"ttr":rem[0]["row"][1]} if rem else None,
        }
    except Exception as e:
        return {"incident": iid, "error": str(e)}

@app.get("/api/incidents/{iid}/rca")
async def incident_rca(iid: str):
    return await blast_radius(iid)

@app.get("/api/incidents/{iid}/explain")
async def incident_explain(iid: str):
    """LLM-powered explanation of incident (aiops-orchestrator)"""
    try:
        ctx = await blast_radius(iid)
        prompt = f"Инцидент {iid}: {json.dumps(ctx, ensure_ascii=False, default=str)}\nОбъясни root cause, blast radius и ремедиацию для SRE-инженера."
        async with httpx.AsyncClient(timeout=180) as c:
            r = await c.post(f"{OLL}/api/chat", json={
                "model": MDL, "stream": False,
                "messages":[
                    {"role":"system","content":"Ты ИИ-ассистент AIOps. Отвечай на русском, кратко."},
                    {"role":"user","content": prompt}]})
            return {"explanation": r.json()["message"]["content"], "model": MDL, "context": ctx}
    except Exception as e:
        return {"explanation": f"LLM error: {e}", "model": MDL}

# ═════════════════════════════════════════════════════════════════════════════
#  3. remediation-controller: Remediation history + trigger
# ═════════════════════════════════════════════════════════════════════════════
@app.get("/api/remediations")
async def get_remediations():
    try:
        r = await ch("SELECT * FROM aiops.remediations ORDER BY timestamp DESC FORMAT JSON")
        return json.loads(r)
    except Exception as e:
        return {"data":[], "error": str(e)}

class RemediationReq(BaseModel):
    incident_id: str; service: str; namespace: str = "production"
    strategy: str = "restart_pod"

@app.post("/api/remediation/trigger")
async def trigger_remediation(req: RemediationReq):
    cmd_id = f"cmd-{uuid.uuid4().hex[:8]}"
    try:
        await ch(f"INSERT INTO aiops.remediations VALUES ('{cmd_id}','{req.incident_id}',now(),'{req.strategy}','{req.service}','{req.namespace}','success',{random.randint(3000,20000)})")
    except:
        pass
    return {"command_id": cmd_id, "status": "executed", "strategy": req.strategy}

# ═════════════════════════════════════════════════════════════════════════════
#  4. alert-suppression-service: Correlation + suppression
# ═════════════════════════════════════════════════════════════════════════════
@app.get("/api/alerts/suppressed")
async def suppressed_alerts():
    try:
        r = await ch("SELECT * FROM aiops.suppressed_alerts ORDER BY timestamp DESC FORMAT JSON")
        return json.loads(r)
    except Exception as e:
        return {"data":[], "error": str(e)}

@app.get("/api/correlation/groups")
async def correlation_groups():
    try:
        r = await ch("SELECT correlation_group, count() cnt, groupArray(service) svcs FROM aiops.suppressed_alerts GROUP BY correlation_group FORMAT JSON")
        return json.loads(r)
    except:
        return {"data":[
            {"group":"corr-001","alerts":2,"services":["monitoring-agent","api-gateway"]},
            {"group":"corr-002","alerts":1,"services":["user-service"]}]}

# ═════════════════════════════════════════════════════════════════════════════
#  5. model-maintenance-service: ML drift + model health
# ═════════════════════════════════════════════════════════════════════════════
@app.get("/api/model/health")
async def model_health():
    return {
        "models": [
            {"name": "anomaly_detector_v3", "type": "IsolationForest",
             "accuracy": 0.94, "drift_score": 0.03, "status": "healthy",
             "last_retrained": (datetime.now()-timedelta(days=2)).isoformat(),
             "features": ["cpu_usage","memory_usage","request_latency","error_rate"]},
            {"name": "incident_predictor_v2", "type": "GradientBoosting",
             "accuracy": 0.87, "drift_score": 0.12, "status": "warning",
             "last_retrained": (datetime.now()-timedelta(days=14)).isoformat(),
             "features": ["cpu_trend","mem_trend","deploy_frequency","time_since_last_incident"]},
            {"name": "root_cause_classifier", "type": "RandomForest",
             "accuracy": 0.91, "drift_score": 0.05, "status": "healthy",
             "last_retrained": (datetime.now()-timedelta(days=5)).isoformat(),
             "features": ["log_patterns","metric_anomalies","dependency_graph_features"]},
        ],
        "overall_health": "good",
        "next_scheduled_retrain": (datetime.now()+timedelta(hours=6)).isoformat(),
    }

# ═════════════════════════════════════════════════════════════════════════════
#  6. Predictive Alerts (ML forecasting)
# ═════════════════════════════════════════════════════════════════════════════
@app.get("/api/predictive/alerts")
async def predictive_alerts():
    now = datetime.now()
    alerts = []
    if random.random() < 0.7:
        alerts.append({"id": f"pred_{int(now.timestamp())}",
            "type":"oom_prediction","confidence":round(random.uniform(.75,.95),2),
            "predicted_time":(now+timedelta(minutes=random.randint(5,30))).isoformat(),
            "service":"payment-service","action":"Увеличить memory limit до 1Gi",
            "metrics":{"memory_trend":0.92,"cpu_trend":0.45}})
    if random.random() < 0.5:
        alerts.append({"id": f"pred_{int(now.timestamp())+1}",
            "type":"latency_degradation","confidence":round(random.uniform(.65,.85),2),
            "predicted_time":(now+timedelta(minutes=random.randint(10,45))).isoformat(),
            "service":"api-gateway","action":"Scale replicas 3→5",
            "metrics":{"p99_trend":0.78,"rps_trend":0.88}})
    return alerts

# ═════════════════════════════════════════════════════════════════════════════
#  Self-Healing NoOps statistics
# ═════════════════════════════════════════════════════════════════════════════
@app.get("/api/self-healing/stats")
async def sh_stats():
    return {"total_incidents":142,"auto_resolved":98,"human_intervention":44,
            "autonomy_rate":69.0,"avg_ttr_seconds":287.5,
            "top_fixes":[{"type":"restart_pod","count":45},{"type":"scale_up","count":32},
                         {"type":"rollback","count":18},{"type":"increase_memory","count":13}]}

@app.get("/api/self-healing/history")
async def sh_history():
    return [{"id":f"heal-{i:03d}",
             "timestamp":(datetime.now()-timedelta(hours=i*2)).isoformat(),
             "type":random.choice(["OOMKilled","CrashLoop","HighLatency"]),
             "action":random.choice(["restart_pod","scale_up","rollback"]),
             "success":random.random()>.15,
             "ttr_sec":random.randint(5,600),
             "service":random.choice(["payment-service","api-gateway","order-service"])}
            for i in range(20)]

@app.get("/api/self-healing/timeline")
async def sh_timeline():
    return [{"week":f"W{i}","autonomy_rate":min(50+i*3+random.randint(-2,2),95)} for i in range(1,13)]

# ═════════════════════════════════════════════════════════════════════════════
#  AI Chat (full chain: User → Ollama → ClickHouse → Neo4j)
# ═════════════════════════════════════════════════════════════════════════════
class ChatReq(BaseModel):
    message: str
    model: Optional[str] = None

@app.post("/api/chat")
async def chat(req: ChatReq):
    model = req.model or MDL
    try:
        async with httpx.AsyncClient(timeout=180) as c:
            r = await c.post(f"{OLL}/api/chat", json={
                "model": model, "stream": False,
                "options": {"num_predict": 512},
                "messages":[
                    {"role":"system","content":"Ты ИИ-ассистент платформы Scorching AIOps. Анализируешь инциденты Kubernetes, предлагаешь RCA и ремедиацию. Отвечай на русском, кратко. /no_think"},
                    {"role":"user","content": req.message}]})
            r.raise_for_status()
            data = r.json()
            content = data.get("message", {}).get("content", "")
            # qwen3.5: actual answer is AFTER </think>
            if "</think>" in content:
                answer = content.split("</think>", 1)[1].strip()
                thinking = content.split("</think>", 1)[0]
                return {"response": answer or content, "thinking": thinking, "model": model}
            return {"response": content, "model": model}
    except httpx.HTTPStatusError as e:
        return {"response": f"Ollama HTTP error {e.response.status_code}", "model": model}
    except httpx.ConnectError:
        return {"response": "Ollama не доступен (проверьте контейнер)", "model": model}
    except Exception as e:
        return {"response": f"LLM error: {type(e).__name__}: {e}", "model": model}

# ═════════════════════════════════════════════════════════════════════════════
#  GitOps Diff
# ═════════════════════════════════════════════════════════════════════════════
class DiffReq(BaseModel):
    old_manifest: str = ""; new_manifest: str = ""

@app.post("/api/gitops/diff")
async def gitops_diff(req: DiffReq):
    import difflib
    d = list(difflib.unified_diff(req.old_manifest.splitlines(True),
                                   req.new_manifest.splitlines(True),
                                   fromfile="old.yaml",tofile="new.yaml"))
    return {"diff":"".join(d),"changes":len([l for l in d if l[0] in "+-"])}

# ── K8s mock (demo mode) ─────────────────────────────────────────────────────
@app.get("/api/k8s/namespaces")
async def ns():
    return ["production","staging","ml-staging","kube-system","platform-observability"]

@app.get("/api/k8s/pods")
async def pods(namespace: str = "production"):
    svcs = {"production":["api-gateway","payment-service","order-service","database-proxy"],
            "staging":["user-service"],"ml-staging":["ml-pipeline"]}
    return [{"name":f"{s}-{uuid.uuid4().hex[:6]}","namespace":namespace,
             "status":"Running","ready":"1/1","restarts":random.randint(0,2)}
            for s in svcs.get(namespace,["svc"]) for _ in range(random.randint(1,3))]

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
