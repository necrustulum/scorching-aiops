"""
apps/webui/backend/api.py — ИСПРАВЛЕННАЯ ВЕРСИЯ

Исправления:
1. SQL-инъекция через f-string в tenant_filter (функции get_platform_metrics,
   get_metrics_timeseries, get_severity_distribution).
   Исходный код: tenant_filter = f" AND labels['tenant'] = '{tenant}'"
   — tenant берётся из query-параметра HTTP-запроса без санитизации.
   Исправление: передаём tenant через params-словарь + параметризованный запрос
   к ClickHouse HTTP API (query параметр + param_ prefix).

2. Синхронный requests.post() в async-обработчиках FastAPI (process_approval).
   Исправление: используем httpx.AsyncClient с await.

3. Аналогичная проблема в ch_query: requests.post блокирует event loop.
   Исправление: ch_query теперь async, использует httpx.AsyncClient.
"""

from fastapi import FastAPI, HTTPException, BackgroundTasks, Query, APIRouter
from fastapi.middleware.cors import CORSMiddleware
from neo4j import GraphDatabase
from neo4j.time import DateTime
from typing import List, Dict, Optional, Any, Literal
import os
import logging
from datetime import datetime

import httpx                        # ИСПРАВЛЕНИЕ: заменяем requests на httpx (async)
from pydantic import BaseModel, Field


class SettingsData(BaseModel):
    neo4j_uri: str = "bolt://aiops-neo4j-dev:7687"
    neo4j_database: str = "neo4j"
    git_repo_url: str = "https://github.com/your-org/aiops-config.git"
    git_branch: str = "main"
    ollama_base_url: str = "http://localhost:11434"
    vllm_base_url: str = "http://localhost:8000"
    autonomous_enabled: bool = False


logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="AIOps Platform API", version="1.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

settings_router = APIRouter(prefix="/api", tags=["settings"])


# ------------------------------
# Neo4j connection
# ------------------------------
class Neo4jConnection:
    def __init__(self):
        self.driver = GraphDatabase.driver(
            os.getenv("NEO4J_URI", "bolt://neo4j:7687"),
            auth=(
                os.getenv("NEO4J_USER", "neo4j"),
                os.getenv("NEO4J_PASSWORD", ""),   # ИСПРАВЛЕНИЕ: убрали дефолтный пароль "password"
            ),
        )

    def get_session(self):
        return self.driver.session()


neo4j_conn = Neo4jConnection()

# ------------------------------
# ClickHouse & Refact & Remediation settings
# ------------------------------
CLICKHOUSE_HTTP_URL = os.getenv(
    "CLICKHOUSE_HTTP_URL",
    "http://clickhouse.platform-clickhouse.svc:8123",
)
CLICKHOUSE_USER = os.getenv("CLICKHOUSE_USER", "default")
CLICKHOUSE_PASSWORD = os.getenv("CLICKHOUSE_PASSWORD", "")   # ИСПРАВЛЕНИЕ: убрали дефолтный пароль

REFACT_URL = os.getenv(
    "REFACT_URL",
    "http://refact-agent.platform-agent-server.svc:8008",
)
REFACT_MODEL = os.getenv("REFACT_MODEL", "gpt-4o-mini")
REFACT_API_KEY = os.getenv("REFACT_API_KEY", "")

REMEDIATION_URL = os.getenv(
    "REMEDIATION_URL",
    "http://remediation-controller.platform-remediation-controller.svc:8080",
)


# ------------------------------
# Helper: normalize Neo4j types
# ------------------------------
def _normalize_value(val):
    if isinstance(val, DateTime):
        return val.to_native().isoformat()
    if isinstance(val, list):
        return [_normalize_value(v) for v in val]
    if isinstance(val, dict):
        return {k: _normalize_value(v) for k, v in val.items()}
    return val


# ИСПРАВЛЕНИЕ: ch_query теперь async, использует httpx вместо requests.
# Исходный requests.post() блокировал event loop FastAPI при каждом запросе к ClickHouse.
async def ch_query(sql: str, params: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
    """
    Async HTTP-клиент к ClickHouse с FORMAT JSON.
    params — словарь {name: value} для параметризованных запросов
    (передаются как param_{name} в query string, экранируются ClickHouse).
    """
    query = sql.strip()
    if not query.lower().endswith("format json"):
        query += " FORMAT JSON"

    query_params: Dict[str, str] = {"query": query}
    # Параметризация через ClickHouse HTTP params:
    # https://clickhouse.com/docs/en/interfaces/http#cli-queries-with-parameters
    if params:
        for k, v in params.items():
            query_params[f"param_{k}"] = str(v)

    auth = (CLICKHOUSE_USER, CLICKHOUSE_PASSWORD)
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(
                CLICKHOUSE_HTTP_URL,
                params=query_params,
                auth=auth,
            )
    except Exception as e:
        logger.error(f"ClickHouse request error: {e}")
        raise HTTPException(status_code=500, detail=f"ClickHouse request error: {e}")

    if resp.status_code != 200:
        logger.error(f"ClickHouse error: {resp.text}")
        raise HTTPException(status_code=500, detail=f"ClickHouse error: {resp.text}")

    data = resp.json()
    return data.get("data", [])


# ------------------------------
# Pydantic models
# ------------------------------
class Incident(BaseModel):
    id: str
    type: str
    confidence: float
    timestamp: str
    description: str
    severity: str
    status: str
    remediation_playbook: Optional[str] = None
    remediation_success: Optional[bool] = None
    remediation_timestamp: Optional[str] = None
    tenant: Optional[str] = None


class RCARequest(BaseModel):
    incident_id: str


class RemediationRequest(BaseModel):
    playbook: str


class PlatformMetrics(BaseModel):
    mttr_minutes: float
    rca_accuracy: float
    autonomous_remediations: int
    total_incidents: int
    active_incidents: int


class TimeSeriesPoint(BaseModel):
    timestamp: datetime
    mttr: Optional[float] = None
    incidents: int
    accuracy: Optional[float] = None


class SeverityPoint(BaseModel):
    name: str
    value: int


class MetricsTimeSeriesResponse(BaseModel):
    series: List[TimeSeriesPoint]
    forecast_incidents_next_hour: Optional[float] = None
    forecast_mttr_next_hour: Optional[float] = None


class Ticket(BaseModel):
    ticket_id: str
    incident_id: str
    status: str
    owner: Optional[str] = None
    created_at: datetime


class IncidentExplanation(BaseModel):
    incident_id: str
    explanation: str
    model: str


class ApprovalItem(BaseModel):
    incident_id: str
    type: str
    playbook: Optional[str]
    pod_name: Optional[str]
    created_at: str
    confidence: Optional[float]


class ApprovalDecision(BaseModel):
    decision: Literal["approve", "reject"]
    comment: Optional[str] = None


# ------------------------------
# Root & health
# ------------------------------
@settings_router.get("/settings")
async def get_settings():
    return SettingsData(
        neo4j_uri=os.getenv("NEO4J_URI", "bolt://aiops-neo4j-dev:7687"),
        neo4j_database=os.getenv("NEO4J_DATABASE", "neo4j"),
        git_repo_url=os.getenv("GIT_REPO_URL", "https://github.com/your-org/aiops-config.git"),
        git_branch=os.getenv("GIT_BRANCH", "main"),
        ollama_base_url=os.getenv("OLLAMA_BASE_URL", "http://localhost:11434"),
        vllm_base_url=os.getenv("VLLM_BASE_URL", "http://localhost:8000"),
        autonomous_enabled=os.getenv("AUTONOMOUS_ENABLED", "false").lower() == "true"
    )


devinfra_router = APIRouter(prefix="/api/devinfra", tags=["DevInfra Tools"])

@devinfra_router.get("/git")
async def devinfra_git_status():
    return {
        "status": "healthy",
        "service": "mcp-server",
        "tools": [
            "read_repo", "write_repo", "generate_k8s_yaml",
            "validate_k8s_yaml", "deploy_via_gitops", "run_tests"
        ],
        "source": "mcp/server/devinfra_tools.py"
    }


@settings_router.post("/settings")
async def save_settings(settings: SettingsData):
    return settings


@app.get("/")
async def root():
    return {"message": "AIOps Platform API", "version": "1.1.0", "status": "healthy"}


@app.get("/api/health")
async def health():
    return {"status": "healthy", "timestamp": datetime.now().isoformat()}


# ------------------------------
# Incidents list (multi-tenant)
# ------------------------------
@app.get("/api/incidents", response_model=Dict)
async def get_incidents(
    limit: int = 50,
    status: Optional[str] = None,
    tenant: Optional[str] = None,
):
    try:
        with neo4j_conn.get_session() as session:
            if tenant:
                query = """
                MATCH (rca:RCAFinding)
                WHERE ($status IS NULL OR rca.status = $status)
                  AND (rca.tenant = $tenant OR rca.namespace = $tenant)
                OPTIONAL MATCH (rca)-[:ROOT_CAUSE]->(cause)
                OPTIONAL MATCH (rca)-[:AFFECTS]->(affected)
                RETURN rca, cause, collect(affected) AS affected_nodes
                ORDER BY rca.timestamp DESC
                LIMIT $limit
                """
                params = {"limit": limit, "status": status, "tenant": tenant}
            else:
                query = """
                MATCH (rca:RCAFinding)
                WHERE $status IS NULL OR rca.status = $status
                OPTIONAL MATCH (rca)-[:ROOT_CAUSE]->(cause)
                OPTIONAL MATCH (rca)-[:AFFECTS]->(affected)
                RETURN rca, cause, collect(affected) AS affected_nodes
                ORDER BY rca.timestamp DESC
                LIMIT $limit
                """
                params = {"limit": limit, "status": status}

            result = session.run(query, **params)
            incidents: List[Dict[str, Any]] = []
            for record in result:
                rca = dict(record["rca"])
                rca = {k: _normalize_value(v) for k, v in rca.items()}
                incidents.append(rca)

        return {"incidents": incidents, "total": len(incidents)}
    except Exception as e:
        logger.error(f"Error fetching incidents: {e}")
        raise HTTPException(status_code=500, detail=str(e))


# ------------------------------
# Metrics — ИСПРАВЛЕНА SQL-инъекция
# ------------------------------
@app.get("/api/metrics", response_model=PlatformMetrics)
async def get_platform_metrics(tenant: Optional[str] = Query(None)) -> PlatformMetrics:
    # ИСПРАВЛЕНИЕ: исходный код формировал SQL через f-string с user-input:
    #   tenant_filter = f" AND labels['tenant'] = '{tenant}'"
    # Это SQL-инъекция — злоумышленник мог передать tenant='; DROP TABLE otel.incidents --
    # Исправление: параметризованный запрос через ClickHouse HTTP params.
    if tenant:
        sql = """
            SELECT
              avgIf(dateDiff('minute', timestamp, resolved_at), resolved_at IS NOT NULL) AS mttr_minutes,
              avg(confidence) AS rca_accuracy,
              count() AS total_incidents,
              countIf(status != 'resolved') AS active_incidents
            FROM otel.incidents
            WHERE timestamp >= now() - INTERVAL 24 HOUR
              AND tenant_id = {tenant_id:String}
        """
        params = {"tenant_id": tenant}
    else:
        sql = """
            SELECT
              avgIf(dateDiff('minute', timestamp, resolved_at), resolved_at IS NOT NULL) AS mttr_minutes,
              avg(confidence) AS rca_accuracy,
              count() AS total_incidents,
              countIf(status != 'resolved') AS active_incidents
            FROM otel.incidents
            WHERE timestamp >= now() - INTERVAL 24 HOUR
        """
        params = None

    rows = await ch_query(sql, params)
    if not rows:
        return PlatformMetrics(
            mttr_minutes=0.0, rca_accuracy=0.0,
            autonomous_remediations=0, total_incidents=0, active_incidents=0,
        )

    row = rows[0]

    if tenant:
        sql_rem = """
            SELECT count() AS c
            FROM otel.incidents
            WHERE timestamp >= now() - INTERVAL 24 HOUR
              AND status = 'resolved'
              AND description ILIKE '%auto-remediation%'
              AND tenant_id = {tenant_id:String}
        """
        rem_params = {"tenant_id": tenant}
    else:
        sql_rem = """
            SELECT count() AS c
            FROM otel.incidents
            WHERE timestamp >= now() - INTERVAL 24 HOUR
              AND status = 'resolved'
              AND description ILIKE '%auto-remediation%'
        """
        rem_params = None

    rem_rows = await ch_query(sql_rem, rem_params)
    auto_rem = rem_rows[0]["c"] if rem_rows else 0

    return PlatformMetrics(
        mttr_minutes=row["mttr_minutes"] or 0.0,
        rca_accuracy=row["rca_accuracy"] or 0.0,
        autonomous_remediations=auto_rem,
        total_incidents=row["total_incidents"],
        active_incidents=row["active_incidents"],
    )


@app.get("/api/metrics/timeseries", response_model=MetricsTimeSeriesResponse)
async def get_metrics_timeseries(
    tenant: Optional[str] = Query(None),
    window_hours: int = 4,
    step_minutes: int = 10,
) -> MetricsTimeSeriesResponse:
    # ИСПРАВЛЕНИЕ: параметры window_hours и step_minutes — числа, но tenant — строка,
    # которая ранее подставлялась в SQL напрямую.
    # window_hours/step_minutes безопасны т.к. типизированы как int FastAPI'ем,
    # но для ясности также убираем f-string для tenant.
    if tenant:
        sql = f"""
            SELECT
              toStartOfInterval(timestamp, INTERVAL {step_minutes} MINUTE) AS ts,
              avgIf(dateDiff('minute', timestamp, resolved_at), resolved_at IS NOT NULL) AS mttr,
              count() AS incidents,
              avg(confidence) AS accuracy
            FROM otel.incidents
            WHERE timestamp >= now() - INTERVAL {window_hours} HOUR
              AND tenant_id = {{tenant_id:String}}
            GROUP BY ts
            ORDER BY ts
        """
        params = {"tenant_id": tenant}
    else:
        sql = f"""
            SELECT
              toStartOfInterval(timestamp, INTERVAL {step_minutes} MINUTE) AS ts,
              avgIf(dateDiff('minute', timestamp, resolved_at), resolved_at IS NOT NULL) AS mttr,
              count() AS incidents,
              avg(confidence) AS accuracy
            FROM otel.incidents
            WHERE timestamp >= now() - INTERVAL {window_hours} HOUR
            GROUP BY ts
            ORDER BY ts
        """
        params = None

    rows = await ch_query(sql, params)

    series: List[TimeSeriesPoint] = [
        TimeSeriesPoint(
            timestamp=row["ts"],
            mttr=row["mttr"],
            incidents=row["incidents"],
            accuracy=row["accuracy"],
        )
        for row in rows
    ]

    def linear_forecast(points: List[TimeSeriesPoint], attr: str) -> Optional[float]:
        if len(points) < 2:
            return None
        xs = list(range(len(points)))
        ys = [getattr(p, attr) or 0.0 for p in points]
        n = len(xs)
        sum_x, sum_y = sum(xs), sum(ys)
        sum_xy = sum(x * y for x, y in zip(xs, ys))
        sum_x2 = sum(x * x for x in xs)
        denom = n * sum_x2 - sum_x * sum_x
        if denom == 0:
            return ys[-1] if ys else None
        a = (n * sum_xy - sum_x * sum_y) / denom
        b = (sum_y - a * sum_x) / n
        return a * n + b

    return MetricsTimeSeriesResponse(
        series=series,
        forecast_incidents_next_hour=linear_forecast(series, "incidents"),
        forecast_mttr_next_hour=linear_forecast(series, "mttr"),
    )


@app.get("/api/metrics/severity", response_model=List[SeverityPoint])
async def get_severity_distribution(
    tenant: Optional[str] = Query(None),
    window_hours: int = 24,
) -> List[SeverityPoint]:
    # ИСПРАВЛЕНИЕ: tenant параметризован
    if tenant:
        sql = f"""
            SELECT severity, count() AS c
            FROM otel.incidents
            WHERE timestamp >= now() - INTERVAL {window_hours} HOUR
              AND tenant_id = {{tenant_id:String}}
            GROUP BY severity
        """
        params = {"tenant_id": tenant}
    else:
        sql = f"""
            SELECT severity, count() AS c
            FROM otel.incidents
            WHERE timestamp >= now() - INTERVAL {window_hours} HOUR
            GROUP BY severity
        """
        params = None

    rows = await ch_query(sql, params)
    mapping = {"critical": "Critical", "high": "High", "medium": "Medium", "low": "Low"}
    return [SeverityPoint(name=mapping.get(r["severity"], r["severity"]), value=r["c"]) for r in rows]


# --- Approvals ---
@app.get("/api/approvals", response_model=List[ApprovalItem])
async def get_pending_approvals() -> List[ApprovalItem]:
    cypher = """
    MATCH (rca:RCAFinding)
    WHERE rca.status = 'pending_approval'
    OPTIONAL MATCH (rca)-[:ROOT_CAUSE]->(cause)
    RETURN rca, cause
    ORDER BY rca.timestamp DESC
    LIMIT 100
    """
    items: List[ApprovalItem] = []
    with neo4j_conn.get_session() as session:
        result = session.run(cypher)
        for rec in result:
            rca = rec["rca"]
            item = ApprovalItem(
                incident_id=rca.get("id", ""),
                type=rca.get("type", "unknown"),
                playbook=rca.get("remediation_playbook"),
                pod_name=rca.get("root_cause_service") or rca.get("pod_name"),
                created_at=str(rca.get("timestamp", "")),
                confidence=rca.get("confidence"),
            )
            items.append(item)
    return items


@app.post("/api/approvals/{incident_id}")
async def process_approval(incident_id: str, body: ApprovalDecision):
    with neo4j_conn.get_session() as session:
        rec = session.run(
            """
            MATCH (rca:RCAFinding {id: $id})
            RETURN rca.id AS id,
                   rca.type AS type,
                   rca.remediation_playbook AS playbook,
                   rca.status AS status
            """,
            id=incident_id,
        ).single()

    if not rec:
        raise HTTPException(status_code=404, detail="Incident not found")

    playbook = rec["playbook"]

    if body.decision == "approve":
        if not playbook:
            raise HTTPException(
                status_code=400,
                detail="Incident has no remediation_playbook configured",
            )

        # ИСПРАВЛЕНИЕ: исходный код использовал синхронный requests.post() внутри async-функции.
        # Это блокировало event loop на время HTTP-запроса к remediation-controller.
        # Заменено на httpx.AsyncClient с await.
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.post(
                    f"{REMEDIATION_URL.rstrip('/')}/api/remediate",
                    json={"incident_id": incident_id, "playbook": playbook},
                    headers={"X-Role": "sre", "X-User-ID": "webui"},
                )
        except Exception as e:
            logger.error(f"Remediation controller request failed: {e}")
            raise HTTPException(
                status_code=502,
                detail=f"Remediation controller request failed: {e}",
            )

        if resp.status_code >= 300:
            logger.error(f"Remediation controller error: {resp.text}")
            raise HTTPException(
                status_code=502,
                detail=f"Remediation controller error: {resp.text}",
            )

        with neo4j_conn.get_session() as session:
            session.run(
                """
                MATCH (rca:RCAFinding {id: $id})
                SET rca.status = 'remediating',
                    rca.approval_comment = $comment,
                    rca.approved_at = datetime()
                """,
                id=incident_id,
                comment=body.comment,
            )

        return {
            "status": "approved",
            "incident_id": incident_id,
            "playbook": playbook,
            "controller_response": (
                resp.json()
                if resp.headers.get("content-type", "").startswith("application/json")
                else resp.text
            ),
        }

    with neo4j_conn.get_session() as session:
        session.run(
            """
            MATCH (rca:RCAFinding {id: $id})
            SET rca.status = 'rejected',
                rca.approval_comment = $comment,
                rca.rejected_at = datetime()
            """,
            id=incident_id,
            comment=body.comment,
        )

    return {"status": "rejected", "incident_id": incident_id}


app.include_router(settings_router)
app.include_router(devinfra_router)
