"""
Lightweight FastAPI для локального тестирования БЕЗ Neo4j/ClickHouse/Kafka
"""

import asyncio
import json
import logging
import random
from datetime import datetime, timedelta
from typing import Any, Dict, List

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sse_starlette.sse import EventSourceResponse

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="AIOps Platform (Lightweight)", version="2.0.0-mock")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ============================================
# MOCK DATA
# ============================================

MOCK_NAMESPACES = ["default", "production", "staging", "development"]

MOCK_STATS = {
    "total_incidents": 156,
    "auto_resolved": 108,
    "human_intervention": 48,
    "autonomy_rate": 69.2,
    "avg_time_to_auto_fix_seconds": 287,
    "top_auto_fixes": [
        {"type": "pod_restart", "count": 45},
        {"type": "scale_deployment", "count": 32},
        {"type": "rollback_deployment", "count": 18},
        {"type": "increase_memory", "count": 13},
    ],
}

MOCK_HISTORY = [
    {
        "id": f"auto-{i}",
        "timestamp": (datetime.now() - timedelta(hours=i)).isoformat(),
        "incident_type": random.choice(
            ["OOMKilled", "CrashLoopBackOff", "ImagePullError"]
        ),
        "action_taken": random.choice(["restart_pod", "scale_up", "rollback"]),
        "success": random.choice([True, True, True, False]),
        "time_to_resolve_seconds": random.randint(60, 600),
        "service": f"webui-backend-{i % 3}",
    }
    for i in range(20)
]

MOCK_TIMELINE = [{"week": f"W{i}", "autonomy_rate": 50 + i * 3} for i in range(1, 8)]

# ============================================
# ENDPOINTS
# ============================================


@app.get("/")
def root():
    return {
        "message": "AIOps Platform API (Lightweight Mock)",
        "version": "2.0.0-mock",
        "features": [
            "Real-time SSE Streaming",
            "K8s Mock API",
            "Predictive Alerts (mock)",
            "Self-Healing Stats (mock)",
        ],
        "mode": "LIGHTWEIGHT - No database required",
    }


@app.get("/api/health")
def health():
    return {
        "status": "healthy",
        "timestamp": datetime.now().isoformat(),
        "components": {
            "neo4j": "mock",
            "clickhouse": "mock",
            "sse_streaming": "enabled",
            "k8s_api": "mock",
            "predictive": "mock",
            "self_healing": "enabled",
        },
    }


# ============================================
# SSE STREAMING
# ============================================


@app.get("/api/devinfra/stream")
async def devinfra_stream(namespace: str = "default"):
    """Real-time SSE stream с mock событиями"""

    async def event_generator():
        # Connected event
        yield {
            "event": "connected",
            "data": json.dumps({"status": "connected", "namespace": namespace}),
        }

        # Mock events каждые 5 секунд
        steps = ["observe", "analyze", "plan", "apply", "verify"]

        for i in range(100):  # Бесконечный цикл
            await asyncio.sleep(5)

            step = steps[i % len(steps)]
            status = "running" if i % 3 == 0 else "success"

            event_data = {
                "id": f"evt-{i}-{datetime.now().timestamp()}",
                "step": step,
                "status": status,
                "timestamp": datetime.now().isoformat(),
                "namespace": namespace,
                "details": {"message": f"Executing {step} step", "iteration": i},
            }

            yield {"event": "devinfra_update", "data": json.dumps(event_data)}

            # Heartbeat каждые 30 секунд
            if i % 6 == 0:
                yield {
                    "event": "heartbeat",
                    "data": json.dumps({"timestamp": datetime.now().isoformat()}),
                }

    return EventSourceResponse(event_generator())


# ============================================
# K8S API (MOCK)
# ============================================


@app.get("/api/k8s/namespaces")
def list_namespaces():
    return {"namespaces": MOCK_NAMESPACES}


@app.post("/api/k8s/namespaces")
def create_namespace(payload: dict):
    name = payload.get("name")
    MOCK_NAMESPACES.append(name)
    logger.info(f"Created mock namespace: {name}")
    return {"status": "created", "name": name}


@app.delete("/api/k8s/namespaces/{name}")
def delete_namespace(name: str):
    if name in MOCK_NAMESPACES:
        MOCK_NAMESPACES.remove(name)
    return {"status": "deleted", "name": name}


@app.get("/api/k8s/resources/{kind}/{namespace}/{name}")
def get_resource(kind: str, namespace: str, name: str):
    mock_yaml = f"""apiVersion: apps/v1
kind: {kind.capitalize()}
metadata:
  name: {name}
  namespace: {namespace}
spec:
  replicas: 2
  selector:
    matchLabels:
      app: {name}
  template:
    metadata:
      labels:
        app: {name}
    spec:
      containers:
      - name: main
        image: nginx:latest
        ports:
        - containerPort: 80
"""
    return {
        "kind": kind,
        "namespace": namespace,
        "name": name,
        "yaml": mock_yaml,
        "data": {"replicas": 2, "image": "nginx:latest"},
    }


@app.post("/api/k8s/apply")
def apply_manifest(payload: dict):
    logger.info("Mock apply: " + str(payload))
    return {
        "status": "applied",
        "objects": ["deployment/test-app"],
        "namespace": payload.get("namespace", "default"),
    }


# ============================================
# PREDICTIVE ALERTS (MOCK)
# ============================================


@app.get("/api/predictive/alerts")
def predictive_alerts():
    return [
        {
            "id": "pred-1",
            "type": "cpu_spike",
            "confidence": 0.82,
            "predicted_time": (datetime.now() + timedelta(minutes=10)).isoformat(),
            "affected_service": "webui-backend",
            "suggested_action": "Scale replicas from 2 to 4",
            "metrics": {
                "cpu_usage_trend": 0.88,
                "cpu_growth_rate": 0.12,
                "current_cpu_percent": 78,
            },
        }
    ]


@app.post("/api/test/mock-prediction")
def trigger_mock_prediction():
    logger.info("Mock prediction triggered!")
    return {"status": "created", "alert_id": "pred-test-123"}


# ============================================
# SELF-HEALING STATS (MOCK)
# ============================================


@app.get("/api/self-healing/stats")
def self_healing_stats():
    return MOCK_STATS


@app.get("/api/self-healing/history")
def self_healing_history():
    return MOCK_HISTORY


@app.get("/api/self-healing/timeline")
def self_healing_timeline():
    return {"timeline": MOCK_TIMELINE}


# ============================================
# GITOPS (MOCK)
# ============================================


@app.post("/api/gitops/diff")
def gitops_diff(payload: dict):
    old = payload.get("old_manifest", "")
    new = payload.get("new_manifest", "")

    diff = f"""--- old.yaml
+++ new.yaml
@@ -5,7 +5,7 @@
   namespace: default
 spec:
-  replicas: 2
+  replicas: 3
   selector:
     matchLabels:
"""

    return {
        "diff": diff,
        "changes": {"additions": 1, "deletions": 1, "modifications": 1},
        "summary": "1 file changed, 1 insertion(+), 1 deletion(-)",
    }


@app.post("/api/gitops/commit")
def gitops_commit(payload: dict):
    logger.info(f"Mock commit: {payload.get('message')}")
    return {
        "status": "committed",
        "branch": payload.get("branch", "main"),
        "commit_sha": "abc123def456",
        "dry_run": payload.get("dry_run", True),
    }


# ============================================
# DEVINFRA AGENT (MOCK)
# ============================================


@app.post("/api/devinfra/plan")
def devinfra_plan(payload: dict):
    description = payload.get("description", "")

    mock_plan = {
        "apiVersion": "v1",
        "kind": "ConfigMap",
        "metadata": {"name": "test-config"},
        "data": {"key": "value"},
    }

    return {
        "incident_id": "inc-123",
        "description": description,
        "branch": "devinfra/inc-123",
        "plan": mock_plan,
        "raw": mock_plan,
    }


@app.post("/api/devinfra/apply")
def devinfra_apply(payload: dict):
    dry_run = payload.get("dryrun", True)

    return {
        "incident_id": "inc-123",
        "branch": "devinfra/inc-123",
        "status": "validation_passed" if dry_run else "applied",
        "remediation_success": not dry_run,
        "applied_objects": [] if dry_run else ["configmap/test-config"],
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
