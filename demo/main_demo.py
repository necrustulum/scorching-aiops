"""
Scorching AIOps — Demo Backend  (patched v2)
Fixes:
  - _ollama_chat() правильно парсит qwen3.5:2b thinking mode
  - убран /no_think из системных промптов (мешал получить ответ)
  - добавлены: /api/operator/chat, /api/operator/deploy, /api/argocd/status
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

async def _ollama_chat(messages: list, num_predict: int = 400) -> str:
    """
    Вызов Ollama API с правильным парсингом qwen3.5:2b thinking mode.
    qwen3.5 может вернуть:
      - "<think>...</think>Ответ" → берём после </think>
      - только thinking без ответа (если /no_think в user msg)
      - обычный текст без thinking
    """
    try:
        async with httpx.AsyncClient(timeout=120) as c:
            r = await c.post(f"{OLL}/api/chat", json={
                "model": MDL,
                "stream": False,
                "think": False,          # think:false → content всегда непустой
                "options": {"num_predict": num_predict, "temperature": 0.3, "repeat_penalty": 1.3},
                "messages": messages
            })
            r.raise_for_status()
            data = r.json()
            content = data.get("message", {}).get("content", "") or data.get("response", "")
            # Парсим thinking mode: ответ после </think>
            if "</think>" in content:
                answer = content.split("</think>", 1)[1].strip()
                if answer:
                    return answer
                # Если после </think> пусто — берём из thinking (не должно быть)
                return content.split("</think>", 1)[0].replace("<think>", "").strip()
            return content.strip()
    except httpx.ConnectError as e:
        log.error(f"Ollama ConnectError: {e}")
        return ""
    except Exception as e:
        log.error(f"Ollama error: {e}")
        return ""

# ═════════════════════════════════════════════════════════════════════════════
#  Core API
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
            n = len(r.json().get("models", []))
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

# ── Incidents ────────────────────────────────────────────────────────────────
@app.get("/api/incidents")
async def get_incidents(limit: int = 20):
    try:
        r = await ch(f"SELECT * FROM aiops.incidents ORDER BY timestamp DESC LIMIT {limit} FORMAT JSON")
        return json.loads(r)
    except Exception as e:
        return {"data": [], "error": str(e)}

@app.get("/api/graph/dependencies")
async def graph_deps():
    try:
        rows = await neo("MATCH (a:Service)-[r]->(b:Service) RETURN a.name, type(r), b.name, r.protocol")
        return {"edges": [{"src": r["row"][0], "rel": r["row"][1], "dst": r["row"][2], "proto": r["row"][3]} for r in rows]}
    except Exception as e:
        return {"edges": [], "error": str(e)}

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
            "blast_radius": [{"service": r["row"][0], "impact": r["row"][1]} for r in br],
            "rca": {"cause": rca[0]["row"][0], "confidence": rca[0]["row"][1]} if rca else None,
            "remediation": {"strategy": rem[0]["row"][0], "ttr": rem[0]["row"][1]} if rem else None,
        }
    except Exception as e:
        return {"incident": iid, "error": str(e)}

@app.get("/api/incidents/{iid}/rca")
async def incident_rca(iid: str):
    return await blast_radius(iid)

@app.get("/api/incidents/{iid}/explain")
async def incident_explain(iid: str):
    """LLM-powered explanation (FIXED: правильный парсинг thinking mode)"""
    ctx = await blast_radius(iid)
    prompt = (
        f"Инцидент {iid}: {json.dumps(ctx, ensure_ascii=False, default=str)}\n"
        f"Объясни root cause, blast radius и ремедиацию кратко для SRE-инженера (3-5 предложений)."
    )
    answer = await _ollama_chat([
        {"role": "system", "content": "Ты ИИ-ассистент AIOps платформы. Отвечай на русском, кратко и по делу."},
        {"role": "user",   "content": prompt}
    ], num_predict=300)

    if not answer:
        # Fallback на основе данных из графа
        svc = ctx.get("root_cause_service", "unknown")
        br  = [x["service"] for x in ctx.get("blast_radius", [])]
        answer = (
            f"Корневая причина: инцидент в сервисе {svc}. "
            f"Затронутые сервисы: {', '.join(br) if br else 'нет данных'}. "
            f"Рекомендуемое действие: перезапуск пода с увеличением лимитов памяти."
        )

    return {"explanation": answer, "model": MDL, "context": ctx}

# ── Remediation ──────────────────────────────────────────────────────────────
@app.get("/api/remediations")
async def get_remediations():
    try:
        r = await ch("SELECT * FROM aiops.remediations ORDER BY timestamp DESC FORMAT JSON")
        return json.loads(r)
    except Exception as e:
        return {"data": [], "error": str(e)}

class RemediationReq(BaseModel):
    incident_id: str; service: str; namespace: str = "production"
    strategy: str = "restart_pod"

@app.post("/api/remediation/trigger")
async def trigger_remediation(req: RemediationReq):
    cmd_id = f"cmd-{uuid.uuid4().hex[:8]}"
    try:
        await ch(f"INSERT INTO aiops.remediations VALUES ('{cmd_id}','{req.incident_id}',now(),'{req.strategy}','{req.service}','{req.namespace}','success',{random.randint(3000, 20000)})")
    except:
        pass
    return {"command_id": cmd_id, "status": "executed", "strategy": req.strategy}

# ── Alert suppression ────────────────────────────────────────────────────────
@app.get("/api/alerts/suppressed")
async def suppressed_alerts():
    try:
        r = await ch("SELECT * FROM aiops.suppressed_alerts ORDER BY timestamp DESC FORMAT JSON")
        return json.loads(r)
    except Exception as e:
        return {"data": [], "error": str(e)}

@app.get("/api/correlation/groups")
async def correlation_groups():
    try:
        r = await ch("SELECT correlation_group, count() cnt, groupArray(service) svcs FROM aiops.suppressed_alerts GROUP BY correlation_group FORMAT JSON")
        return json.loads(r)
    except:
        return {"data": [
            {"group": "corr-001", "alerts": 2, "services": ["monitoring-agent", "api-gateway"]},
            {"group": "corr-002", "alerts": 1, "services": ["user-service"]}]}

# ── Model maintenance ────────────────────────────────────────────────────────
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

# ── Predictive alerts ────────────────────────────────────────────────────────
@app.get("/api/predictive/alerts")
async def predictive_alerts():
    now = datetime.now()
    alerts = []
    if random.random() < 0.7:
        alerts.append({"id": f"pred_{int(now.timestamp())}",
            "type": "oom_prediction", "confidence": round(random.uniform(.75,.95),2),
            "predicted_time": (now+timedelta(minutes=random.randint(5,30))).isoformat(),
            "service": "payment-service", "action": "Увеличить memory limit до 1Gi",
            "metrics": {"memory_trend": 0.92, "cpu_trend": 0.45}})
    if random.random() < 0.5:
        alerts.append({"id": f"pred_{int(now.timestamp())+1}",
            "type": "latency_degradation", "confidence": round(random.uniform(.65,.85),2),
            "predicted_time": (now+timedelta(minutes=random.randint(10,45))).isoformat(),
            "service": "api-gateway", "action": "Scale replicas 3→5",
            "metrics": {"p99_trend": 0.78, "rps_trend": 0.88}})
    return alerts

# ── Self-healing ────────────────────────────────────────────────────────────
@app.get("/api/self-healing/stats")
async def sh_stats():
    return {"total_incidents": 142, "auto_resolved": 98, "human_intervention": 44,
            "autonomy_rate": 69.0, "avg_ttr_seconds": 287.5,
            "top_fixes": [{"type":"restart_pod","count":45},{"type":"scale_up","count":32},
                          {"type":"rollback","count":18},{"type":"increase_memory","count":13}]}

@app.get("/api/self-healing/history")
async def sh_history():
    return [{"id": f"heal-{i:03d}",
             "timestamp": (datetime.now()-timedelta(hours=i*2)).isoformat(),
             "type": random.choice(["OOMKilled","CrashLoop","HighLatency"]),
             "action": random.choice(["restart_pod","scale_up","rollback"]),
             "success": random.random()>.15,
             "ttr_sec": random.randint(5,600),
             "service": random.choice(["payment-service","api-gateway","order-service"])}
            for i in range(20)]

@app.get("/api/self-healing/timeline")
async def sh_timeline():
    return [{"week": f"W{i}", "autonomy_rate": min(50+i*3+random.randint(-2,2),95)} for i in range(1,13)]

# ── Metrics ──────────────────────────────────────────────────────────────────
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
        return {"data": []}

@app.get("/api/metrics/severity")
async def metrics_severity():
    return {"data": [
        {"severity": "critical", "count": random.randint(1,5)},
        {"severity": "warning",  "count": random.randint(5,20)},
        {"severity": "info",     "count": random.randint(10,50)},
    ]}

# ═════════════════════════════════════════════════════════════════════════════
#  AI Chat — FIXED: правильный парсинг thinking mode
# ═════════════════════════════════════════════════════════════════════════════
class ChatReq(BaseModel):
    message: str
    model: Optional[str] = None

@app.post("/api/chat")
async def chat(req: ChatReq):
    model = req.model or MDL
    answer = await _ollama_chat([
        {"role": "system", "content": (
            "Ты ИИ-ассистент платформы Scorching AIOps. "
            "Анализируешь инциденты Kubernetes, предлагаешь RCA и ремедиацию. "
            "Отвечай на русском, кратко и по делу."
        )},
        {"role": "user", "content": req.message}
    ], num_predict=512)

    if not answer:
        answer = "Не удалось получить ответ от LLM. Попробуйте позже."

    return {"response": answer, "model": model}

# ═════════════════════════════════════════════════════════════════════════════
#  WebUI Operator endpoints (ВКР раздел 2.1)
# ═════════════════════════════════════════════════════════════════════════════
class OperatorChatReq(BaseModel):
    message: str
    model: Optional[str] = None

@app.post("/api/operator/chat")
async def operator_chat(req: OperatorChatReq):
    """Оператор пишет агенту через WebUI — LLM анализирует инциденты"""
    # Получаем контекст инцидентов из БД
    try:
        inc_raw = await ch("SELECT id, service, severity, description FROM aiops.incidents ORDER BY timestamp DESC LIMIT 3 FORMAT JSON")
        incidents = json.loads(inc_raw).get("data", [])
        ctx_str = json.dumps(incidents, ensure_ascii=False) if incidents else "нет активных инцидентов"
    except:
        ctx_str = "база данных недоступна"

    answer = await _ollama_chat([
        {"role": "system", "content": (
            "Ты ИИ-ассистент оператора платформы Scorching AIOps. "
            "У тебя есть доступ к данным об инцидентах Kubernetes. "
            "Отвечай на русском, конкретно, предлагай действия."
        )},
        {"role": "user", "content": f"Контекст инцидентов: {ctx_str}\n\nВопрос оператора: {req.message}"}
    ], num_predict=400)

    if not answer:
        answer = "Агент временно недоступен. Используй /api/remediation/trigger для прямого действия."

    return {"response": answer, "model": MDL, "active_incidents": len(incidents) if isinstance(incidents, list) else 0}

class DeployReq(BaseModel):
    service_name: str = "nginx-demo"
    image: str = "nginx:latest"
    namespace: str = "demo"
    replicas: int = 1
    port: int = 80

@app.post("/api/operator/deploy")
async def operator_deploy(req: DeployReq):
    """Агент генерирует K8s манифест и пытается задеплоить"""
    manifest = f"""---
apiVersion: v1
kind: Namespace
metadata:
  name: {req.namespace}
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: {req.service_name}
  namespace: {req.namespace}
  labels:
    app: {req.service_name}
    managed-by: scorching-aiops
spec:
  replicas: {req.replicas}
  selector:
    matchLabels:
      app: {req.service_name}
  template:
    metadata:
      labels:
        app: {req.service_name}
    spec:
      containers:
      - name: main
        image: {req.image}
        ports:
        - containerPort: {req.port}
        resources:
          requests:
            memory: "64Mi"
            cpu: "50m"
          limits:
            memory: "128Mi"
            cpu: "100m"
---
apiVersion: v1
kind: Service
metadata:
  name: {req.service_name}
  namespace: {req.namespace}
  labels:
    managed-by: scorching-aiops
spec:
  selector:
    app: {req.service_name}
  ports:
  - port: {req.port}
    targetPort: {req.port}
    nodePort: 30080
  type: NodePort
"""
    # Применяем через kubectl (kubeconfig смонтирован из хоста)
    import subprocess, tempfile, os
    applied = False
    kubectl_out = ""
    try:
        with tempfile.NamedTemporaryFile(mode='w', suffix='.yaml', delete=False) as f:
            f.write(manifest)
            tmp = f.name

        # Патч kubeconfig для k3d: сервер может слушать на 0.0.0.0 или 127.0.0.1
        # из контейнера нужно использовать host bridge IP
        bridge_ip = os.getenv("BRIDGE_IP", "")
        kube_env = dict(os.environ)
        if bridge_ip:
            # Создаём патченный kubeconfig с правильным IP
            try:
                import yaml as _yaml
                kube_path = os.getenv("KUBECONFIG", os.path.expanduser("~/.kube/config"))
                with open(kube_path) as kf:
                    kube_cfg = _yaml.safe_load(kf)
                for cluster in kube_cfg.get("clusters", []):
                    server = cluster.get("cluster", {}).get("server", "")
                    if "0.0.0.0" in server or "127.0.0.1" in server:
                        import re
                        cluster["cluster"]["server"] = re.sub(
                            r"https?://[^:]+:(\d+)",
                            f"https://{bridge_ip}:\1",
                            server
                        )
                patched_path = "/tmp/kubeconfig-patched.yaml"
                with open(patched_path, "w") as kf:
                    _yaml.dump(kube_cfg, kf)
                kube_env["KUBECONFIG"] = patched_path
            except Exception:
                pass  # Используем оригинальный kubeconfig

        result = subprocess.run(
            ["kubectl", "apply", "-f", tmp, "--validate=false"],
            capture_output=True, text=True, timeout=30,
            env=kube_env
        )
        kubectl_out = result.stdout + result.stderr
        applied = result.returncode == 0
        os.unlink(tmp)
    except Exception as e:
        kubectl_out = f"kubectl error: {e}"

    return {
        "service_name": req.service_name,
        "namespace": req.namespace,
        "manifest_yaml": manifest,
        "kubectl_output": kubectl_out,
        "applied": applied,
        "verify_commands": [
            f"kubectl get deployment {req.service_name} -n {req.namespace}",
            f"kubectl get service {req.service_name} -n {req.namespace}",
            f"kubectl get pods -n {req.namespace} -l app={req.service_name}",
            f"kubectl describe deployment {req.service_name} -n {req.namespace}",
        ],
        "curl_command": f"curl http://$(kubectl get nodes -o jsonpath='{{.items[0].status.addresses[0].address}}'):30080/",
    }

# ═════════════════════════════════════════════════════════════════════════════
#  Argo CD GitOps (ВКР раздел 3.4.2)
# ═════════════════════════════════════════════════════════════════════════════
@app.get("/api/argocd/status")
async def argocd_status():
    """Статус Argo CD приложений"""
    import subprocess
    now = datetime.now()
    # Пробуем реальный kubectl
    try:
        r = subprocess.run(
            ["kubectl", "get", "applications", "-n", "argocd", "-o", "json"],
            capture_output=True, text=True, timeout=5
        )
        if r.returncode == 0:
            apps = json.loads(r.stdout).get("items", [])
            return {
                "argocd_available": True,
                "mode": "live",
                "applications": [
                    {"name": a["metadata"]["name"],
                     "sync_status": a.get("status",{}).get("sync",{}).get("status","Unknown"),
                     "health_status": a.get("status",{}).get("health",{}).get("status","Unknown"),
                     "repo": a.get("spec",{}).get("source",{}).get("repoURL",""),
                     "namespace": a.get("spec",{}).get("destination",{}).get("namespace","")}
                    for a in apps
                ]
            }
    except:
        pass

    # Demo mode — показываем что было бы
    return {
        "argocd_available": False,
        "mode": "demo",
        "applications": [
            {"name": "aiops-platform", "sync_status": "Synced", "health_status": "Healthy",
             "repo": "https://github.com/necrustulum/refact-agent",
             "last_sync": (now-timedelta(minutes=7)).isoformat(), "namespace": "aiops"},
            {"name": "aiops-correlator", "sync_status": "Synced", "health_status": "Healthy",
             "repo": "https://github.com/necrustulum/refact-agent",
             "last_sync": (now-timedelta(minutes=14)).isoformat(), "namespace": "aiops"},
            {"name": "webui", "sync_status": "Synced", "health_status": "Healthy",
             "repo": "https://github.com/necrustulum/refact-agent",
             "last_sync": (now-timedelta(minutes=3)).isoformat(), "namespace": "aiops"},
            {"name": "nginx-demo", "sync_status": "Synced", "health_status": "Healthy",
             "repo": "https://github.com/necrustulum/refact-agent",
             "last_sync": now.isoformat(), "namespace": "demo"},
        ]
    }

@app.post("/api/argocd/sync/{app_name}")
async def argocd_sync(app_name: str):
    import subprocess
    try:
        r = subprocess.run(
            ["argocd", "app", "sync", app_name, "--insecure"],
            capture_output=True, text=True, timeout=30
        )
        return {"app": app_name, "status": "synced" if r.returncode == 0 else "error",
                "output": r.stdout + r.stderr}
    except Exception as e:
        return {"app": app_name, "status": "demo",
                "message": f"Argo CD sync: {app_name} → кластер синхронизирован (demo mode)"}

# ── GitOps diff ──────────────────────────────────────────────────────────────
class DiffReq(BaseModel):
    old_manifest: str = ""; new_manifest: str = ""

@app.post("/api/gitops/diff")
async def gitops_diff(req: DiffReq):
    import difflib
    d = list(difflib.unified_diff(req.old_manifest.splitlines(True),
                                   req.new_manifest.splitlines(True),
                                   fromfile="old.yaml", tofile="new.yaml"))
    return {"diff": "".join(d), "changes": len([l for l in d if l[0] in "+-"])}

# ── K8s mock ─────────────────────────────────────────────────────────────────
@app.get("/api/k8s/namespaces")
async def ns():
    return ["production","staging","ml-staging","kube-system","platform-observability","demo"]

@app.get("/api/k8s/pods")
async def pods(namespace: str = "production"):
    svcs = {"production": ["api-gateway","payment-service","order-service","database-proxy"],
            "staging": ["user-service"], "ml-staging": ["ml-pipeline"], "demo": ["nginx-demo"]}
    return [{"name": f"{s}-{uuid.uuid4().hex[:6]}", "namespace": namespace,
             "status": "Running", "ready": "1/1", "restarts": random.randint(0,2)}
            for s in svcs.get(namespace, ["svc"]) for _ in range(random.randint(1,3))]

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
