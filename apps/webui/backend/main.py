from fastapi import FastAPI
from typing import List, Dict

app = FastAPI()

@app.get("/api/incidents")
def list_incidents() -> List[Dict]:
  return [
    {"id": "inc-123", "title": "Высокая задержка на /api/users", "status": "investigating", "mttr_seconds": 420, "root_cause": "db_pool_exhaustion"},
    {"id": "inc-456", "title": "Сбой в цикле перезапуска в checkout-service", "status": "resolved", "mttr_seconds": 180, "root_cause": "oom_killed"},
  ]

@app.post("/api/incidents/{id}/remediate")
def remediate(id: str):
  return {"status": "accepted", "remediation_id": f"rem-{id}"}

@app.get("/api/rca/{id}")
def get_rca(id: str):
  return {
    "incident_id": id,
    "graph": {
      "nodes": [
        {"id": "frontend", "type": "service", "metric": "p95_latency=1.2s"},
        {"id": "api", "type": "service", "metric": "error_rate=15%"},
        {"id": "db", "type": "database", "metric": "connection_pool_exhausted"}
      ],
      "edges": [
        {"from": "frontend", "to": "api", "reason": "timeout"},
        {"from": "api", "to": "db", "reason": "connection_failure"}
      ],
      "confidence": 0.85
    }
  }

@app.get("/healthz")
def healthz():
  return {"status": "ok"}
