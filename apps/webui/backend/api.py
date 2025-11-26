from fastapi import FastAPI, HTTPException, BackgroundTasks, Query
from fastapi.middleware.cors import CORSMiddleware
from neo4j import GraphDatabase
from typing import List, Dict, Optional, Any, Literal
import os
import logging
from datetime import datetime, timedelta

import requests
from pydantic import BaseModel

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="AIOps Platform API", version="1.1.0")

# CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ------------------------------
# Neo4j connection
# ------------------------------
class Neo4jConnection:
    def __init__(self):
        self.driver = GraphDatabase.driver(
            os.getenv("NEO4J_URI", "bolt://neo4j:7687"),
            auth=(
                os.getenv("NEO4J_USER", "neo4j"),
                os.getenv("NEO4J_PASSWORD", "password"),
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
CLICKHOUSE_PASSWORD = os.getenv("CLICKHOUSE_PASSWORD", "clickhouse_password")

REFACT_URL = os.getenv(
    "REFACT_URL",
    "http://refact-agent.platform-agent-server.svc:8008",
)
REFACT_MODEL = os.getenv("REFACT_MODEL", "gpt-4o-mini")
REFACT_API_KEY = os.getenv("REFACT_API_KEY", "")

REMEDIATION_URL = os.getenv(
    "REMEDIATION_URL",
    "http://remediation-controller.platform-remediation.svc:8080",
)


def ch_query(sql: str) -> List[Dict[str, Any]]:
    """
    Простой HTTP‑клиент к ClickHouse с FORMAT JSON.
    """
    query = sql.strip()
    if not query.lower().endswith("format json"):
        query += " FORMAT JSON"
    auth = (CLICKHOUSE_USER, CLICKHOUSE_PASSWORD)
    try:
        resp = requests.post(
            CLICKHOUSE_HTTP_URL,
            params={"query": query},
            auth=auth,
            timeout=10,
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


# --- NEW: Approvals models ---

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
@app.get("/")
async def root():
    return {"message": "AIOps Platform API", "version": "1.1.0"}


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
    """
    Список инцидентов с опциональной фильтрацией по статусу и tenant/namespace.
    """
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
                rca = record["rca"]
                affected_nodes = record["affected_nodes"] or []
                incident = {
                    "id": rca.get("id", ""),
                    "type": rca.get("type", "unknown"),
                    "confidence": rca.get("confidence", 0.0),
                    "timestamp": rca.get("timestamp", ""),
                    "description": rca.get("description", ""),
                    "severity": rca.get("severity", "medium"),
                    "status": rca.get("status", "new"),
                    "remediation_playbook": rca.get("remediation_playbook"),
                    "remediation_success": rca.get("remediation_success"),
                    "remediation_timestamp": rca.get("remediation_timestamp"),
                    "tenant": rca.get("tenant"),
                    "root_cause": dict(record["cause"]) if record["cause"] else None,
                    "affected_services": [dict(node) for node in affected_nodes],
                }
                incidents.append(incident)

            return {"incidents": incidents}
    except Exception as e:
        logger.error(f"Error fetching incidents: {e}")
        raise HTTPException(status_code=500, detail=str(e))


# ------------------------------
# RCA graph for incident
# ------------------------------
@app.get("/api/incidents/{incident_id}/rca")
async def get_incident_rca(incident_id: str):
    """RCA граф. Возвращает пустой граф если данных нет."""
    try:
        with neo4j_conn.get_session() as session:
            query = """
            MATCH (rca:RCAFinding {id: $incident_id})
            OPTIONAL MATCH path = (rca)-[rels*1..3]-(node)
            WITH rca, collect(DISTINCT nodes(path)) AS nsets, collect(DISTINCT rels) AS rsets
            WITH rca, reduce(ns = [], n IN nsets | ns + n) AS nodes,
                 reduce(rs = [], r IN rsets | rs + r) AS relationships
            RETURN nodes, relationships
            """
            result = session.run(query, incident_id=incident_id)
            record = result.single()
            
            # Если инцидента нет в Neo4j, возвращаем пустой граф
            if not record or not record["nodes"]:
                return {"nodes": [], "relationships": []}
            
            nodes = []
            relationships = []
            for node in record["nodes"]:
                nodes.append({
                    "id": str(node.id),
                    "labels": list(node.labels),
                    "properties": dict(node),
                })
            for rel in record["relationships"]:
                relationships.append({
                    "id": str(rel.id),
                    "type": rel.type,
                    "start": str(rel.start_node.id),
                    "end": str(rel.end_node.id),
                    "properties": dict(rel),
                })
            return {"nodes": nodes, "relationships": relationships}
    except Exception as e:
        logger.error(f"Error fetching RCA: {e}")
        # Возвращаем пустой граф вместо 500
        return {"nodes": [], "relationships": []}


# ------------------------------
# Helper: RCA subgraph for LLM
# ------------------------------
def build_rca_subgraph_json(incident_id: str) -> Dict[str, Any]:
    """
    Собирает небольшой подграф вокруг RCAFinding для LLM‑объяснения.
    """
    cypher = """
    MATCH (i:RCAFinding {id: $id})
    OPTIONAL MATCH path = (i)-[*1..3]-(n)
    WITH i, nodes(path) AS ns, relationships(path) AS rs
    UNWIND ns AS n
    UNWIND rs AS r
    WITH i, collect(DISTINCT n) AS nodes, collect(DISTINCT r) AS rels
    RETURN i, nodes, rels
    """
    with neo4j_conn.get_session() as session:
        rec = session.run(cypher, id=incident_id).single()
        if not rec:
            return {}

        i = rec["i"]
        nodes = rec["nodes"]
        rels = rec["rels"]

    def serialize_node(n):
        return {
            "id": str(n.id),
            "labels": list(n.labels),
            "properties": dict(n),
        }

    def serialize_rel(r):
        return {
            "id": str(r.id),
            "type": r.type,
            "start": str(r.start_node.id),
            "end": str(r.end_node.id),
            "properties": dict(r),
        }

    return {
        "incident": serialize_node(i),
        "nodes": [serialize_node(n) for n in nodes],
        "relationships": [serialize_rel(r) for r in rels],
    }


@app.get("/api/incidents/{incident_id}/explanation", response_model=IncidentExplanation)
async def explain_incident_rca(incident_id: str):
    """LLM объяснение RCA. Возвращает заглушку если данных нет."""
    try:
        graph_json = build_rca_subgraph_json(incident_id)
        
        # Если графа нет, возвращаем заглушку
        if not graph_json or not graph_json.get("nodes"):
            return IncidentExplanation(
                incident_id=incident_id,
                explanation="RCA граф для этого инцидента пока не построен. Возможно, aiops-correlator ещё не обработал телеметрию или инцидент был создан вручную.",
                model="N/A"
            )
        
        prompt = f"""AIOps анализ Kubernetes инцидента. 
Вот JSON граф из Neo4j с узлами и связями. Кратко объясни:
1) Что пошло не так (root cause)
2) Какие сервисы затронуты
3) Какую ремедиацию предлагаешь

{graph_json}
"""
        
        headers = {"Content-Type": "application/json"}
        if REFACT_API_KEY:
            headers["Authorization"] = f"Bearer {REFACT_API_KEY}"
        
        payload = {
            "model": REFACT_MODEL,
            "messages": [
                {"role": "system", "content": "SRE AIOps ассистент."},
                {"role": "user", "content": prompt},
            ],
            "temperature": 0.2,
            "max_tokens": 400,
        }
        
        try:
            resp = requests.post(
                f"{REFACT_URL.rstrip('/')}/v1/chat/completions",
                json=payload,
                headers=headers,
                timeout=30,
            )
            resp.raise_for_status()
        except Exception as e:
            logger.error(f"Refact error: {e}")
            # Возвращаем fallback вместо 502
            return IncidentExplanation(
                incident_id=incident_id,
                explanation=f"LLM недоступен ({e}). RCA граф содержит {len(graph_json.get('nodes', []))} узлов.",
                model=REFACT_MODEL
            )
        
        data = resp.json()
        try:
            explanation_text = data["choices"][0]["message"]["content"]
        except Exception:
            raise HTTPException(status_code=500, detail="Invalid LLM response")
        
        return IncidentExplanation(
            incident_id=incident_id,
            explanation=explanation_text,
            model=REFACT_MODEL,
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Explanation error: {e}")
        return IncidentExplanation(
            incident_id=incident_id,
            explanation=f"Не удалось сгенерировать объяснение: {str(e)}",
            model="error"
        )


# ------------------------------
# ITSM‑тикеты поверх Neo4j
# ------------------------------
def ensure_ticket_for_incident(
    incident_id: str,
    owner: Optional[str],
    status: str,
) -> Ticket:
    """
    Создаёт или обновляет Ticket для инцидента в Neo4j.
    """
    ticket_id = f"INC-{incident_id}"
    cypher = """
    MATCH (i:RCAFinding {id: $incident_id})
    MERGE (t:Ticket {ticket_id: $ticket_id})
    ON CREATE SET
      t.status = $status,
      t.owner = $owner,
      t.created_at = datetime()
    ON MATCH SET
      t.status = coalesce($status, t.status),
      t.owner = coalesce($owner, t.owner)
    MERGE (t)-[:FOR_INCIDENT]->(i)
    RETURN t.ticket_id AS ticket_id, i.id AS incident_id,
           t.status AS status, t.owner AS owner, t.created_at AS created_at
    """
    with neo4j_conn.get_session() as session:
        rec = session.run(
            cypher,
            incident_id=incident_id,
            ticket_id=ticket_id,
            status=status,
            owner=owner,
        ).single()
        if not rec:
            raise HTTPException(status_code=500, detail="Failed to create ticket")
        return Ticket(
            ticket_id=rec["ticket_id"],
            incident_id=rec["incident_id"],
            status=rec["status"],
            owner=rec["owner"],
            created_at=rec["created_at"].to_native(),
        )


@app.post("/api/incidents/{incident_id}/tickets", response_model=Ticket)
async def create_ticket_for_incident(
    incident_id: str,
    owner: Optional[str] = Query(None),
):
    """
    Явно создать/обновить тикет для инцидента.
    """
    return ensure_ticket_for_incident(incident_id, owner=owner, status="open")


@app.get("/api/incidents/{incident_id}/tickets", response_model=List[Ticket])
async def list_tickets_for_incident(incident_id: str):
    """
    Все тикеты, связанные с инцидентом.
    """
    cypher = """
    MATCH (t:Ticket)-[:FOR_INCIDENT]->(i:RCAFinding {id: $incident_id})
    RETURN t.ticket_id AS ticket_id, i.id AS incident_id,
           t.status AS status, t.owner AS owner, t.created_at AS created_at
    ORDER BY t.created_at DESC
    """
    with neo4j_conn.get_session() as session:
        result = session.run(cypher, incident_id=incident_id)
        tickets: List[Ticket] = [
            Ticket(
                ticket_id=rec["ticket_id"],
                incident_id=rec["incident_id"],
                status=rec["status"],
                owner=rec["owner"],
                created_at=rec["created_at"].to_native(),
            )
            for rec in result
        ]
    return tickets


# ------------------------------
# Remediation endpoints (обновлены: статус тикета)
# ------------------------------
@app.post("/api/remediate/{incident_id}")
async def trigger_remediation(
    incident_id: str,
    request: RemediationRequest,
    background_tasks: BackgroundTasks,
):
    """
    Запуск авто‑ремедиации для инцидента.
    """
    try:
        with neo4j_conn.get_session() as session:
            session.run(
                """
                MATCH (rca:RCAFinding {id: $id})
                SET rca.status = 'remediating',
                    rca.remediation_playbook = $playbook,
                    rca.remediation_started = datetime()
                """,
                id=incident_id,
                playbook=request.playbook,
            )

        # тикет в статус in_progress
        ensure_ticket_for_incident(
            incident_id=incident_id, owner=None, status="in_progress"
        )

        background_tasks.add_task(execute_remediation, incident_id, request.playbook)

        return {
            "status": "remediation_triggered",
            "incident_id": incident_id,
            "playbook": request.playbook,
        }

    except Exception as e:
        logger.error(f"Error triggering remediation: {e}")
        raise HTTPException(status_code=500, detail=str(e))


async def execute_remediation(incident_id: str, playbook: str):
    """
    Выполнение ремедиации в фоне (здесь можно вызывать Ansible/Argo Rollouts и т.п.).
    """
    try:
        import asyncio

        await asyncio.sleep(10)  # эмуляция работы

        with neo4j_conn.get_session() as session:
            session.run(
                """
                MATCH (rca:RCAFinding {id: $id})
                SET rca.status = 'resolved',
                    rca.remediation_success = true,
                    rca.remediation_completed = datetime()
                """,
                id=incident_id,
            )

        # тикет в статус resolved
        ensure_ticket_for_incident(
            incident_id=incident_id, owner=None, status="resolved"
        )

        logger.info(
            f"Successfully remediated incident {incident_id} with playbook {playbook}"
        )

    except Exception as e:
        logger.error(f"Remediation failed for {incident_id}: {e}")
        with neo4j_conn.get_session() as session:
            session.run(
                """
                MATCH (rca:RCAFinding {id: $id})
                SET rca.status = 'failed',
                    rca.remediation_success = false,
                    rca.remediation_error = $error
                """,
                id=incident_id,
                error=str(e),
            )
        ensure_ticket_for_incident(
            incident_id=incident_id, owner=None, status="failed"
        )


# ------------------------------
# Metrics & KPIs (ClickHouse)
# ------------------------------
@app.get("/api/metrics", response_model=PlatformMetrics)
def get_platform_metrics(tenant: Optional[str] = Query(None)) -> PlatformMetrics:
    """
    Агрегированные метрики платформы за последние 24 часа из otel.incidents.
    """
    tenant_filter = ""
    if tenant:
        tenant_filter = f" AND labels['tenant'] = '{tenant}'"

    sql = f"""
        SELECT
          avgIf(dateDiff('minute', timestamp, resolved_at), resolved_at IS NOT NULL) AS mttr_minutes,
          avg(confidence) AS rca_accuracy,
          count() AS total_incidents,
          countIf(status != 'resolved') AS active_incidents
        FROM otel.incidents
        WHERE timestamp >= now() - INTERVAL 24 HOUR
        {tenant_filter}
    """
    rows = ch_query(sql)
    if not rows:
        return PlatformMetrics(
            mttr_minutes=0.0,
            rca_accuracy=0.0,
            autonomous_remediations=0,
            total_incidents=0,
            active_incidents=0,
        )

    row = rows[0]

    sql_rem = f"""
        SELECT count() AS c
        FROM otel.incidents
        WHERE timestamp >= now() - INTERVAL 24 HOUR
          AND status = 'resolved'
          AND description ILIKE '%auto-remediation%'
        {tenant_filter}
    """
    rem_rows = ch_query(sql_rem)
    auto_rem = rem_rows[0]["c"] if rem_rows else 0

    return PlatformMetrics(
        mttr_minutes=row["mttr_minutes"] or 0.0,
        rca_accuracy=row["rca_accuracy"] or 0.0,
        autonomous_remediations=auto_rem,
        total_incidents=row["total_incidents"],
        active_incidents=row["active_incidents"],
    )


@app.get("/api/metrics/timeseries", response_model=MetricsTimeSeriesResponse)
def get_metrics_timeseries(
    tenant: Optional[str] = Query(None),
    window_hours: int = 4,
    step_minutes: int = 10,
) -> MetricsTimeSeriesResponse:
    """
    Тайм‑серия MTTR/incident volume/accuracy + простой линейный прогноз на следующее окно.
    """
    tenant_filter = ""
    if tenant:
        tenant_filter = f" AND labels['tenant'] = '{tenant}'"

    sql = f"""
        SELECT
          toStartOfInterval(timestamp, INTERVAL {step_minutes} MINUTE) AS ts,
          avgIf(dateDiff('minute', timestamp, resolved_at), resolved_at IS NOT NULL) AS mttr,
          count() AS incidents,
          avg(confidence) AS accuracy
        FROM otel.incidents
        WHERE timestamp >= now() - INTERVAL {window_hours} HOUR
        {tenant_filter}
        GROUP BY ts
        ORDER BY ts
    """
    rows = ch_query(sql)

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
        sum_x = sum(xs)
        sum_y = sum(ys)
        sum_xy = sum(x * y for x, y in zip(xs, ys))
        sum_x2 = sum(x * x for x in xs)
        denom = n * sum_x2 - sum_x * sum_x
        if denom == 0:
            return ys[-1] if ys else None
        a = (n * sum_xy - sum_x * sum_y) / denom
        b = (sum_y - a * sum_x) / n
        next_x = n
        return a * next_x + b

    forecast_incidents = linear_forecast(series, "incidents")
    forecast_mttr = linear_forecast(series, "mttr")

    return MetricsTimeSeriesResponse(
        series=series,
        forecast_incidents_next_hour=forecast_incidents,
        forecast_mttr_next_hour=forecast_mttr,
    )


@app.get("/api/metrics/severity", response_model=List[SeverityPoint])
def get_severity_distribution(
    tenant: Optional[str] = Query(None),
    window_hours: int = 24,
) -> List[SeverityPoint]:
    """
    Распределение инцидентов по severity за окно времени.
    """
    tenant_filter = ""
    if tenant:
        tenant_filter = f" AND labels['tenant'] = '{tenant}'"

    sql = f"""
        SELECT severity, count() AS c
        FROM otel.incidents
        WHERE timestamp >= now() - INTERVAL {window_hours} HOUR
        {tenant_filter}
        GROUP BY severity
    """
    rows = ch_query(sql)

    mapping = {
        "critical": "Critical",
        "high": "High",
        "medium": "Medium",
        "low": "Low",
    }
    result: List[SeverityPoint] = []
    for row in rows:
        name = mapping.get(row["severity"], row["severity"])
        result.append(SeverityPoint(name=name, value=row["c"]))
    return result


# ------------------------------
# Static playbooks list
# ------------------------------
@app.get("/api/playbooks")
async def get_playbooks():
    """
    Справочник доступных playbook'ов для ремедиации.
    """
    return {
        "playbooks": [
            {
                "name": "restart-pod",
                "description": "Restart failing pod",
                "conditions": [
                    {
                        "metric": "pod_restart_count",
                        "operator": ">",
                        "value": 3,
                        "duration": "5m",
                    }
                ],
            },
            {
                "name": "scale-up",
                "description": "Scale up deployment",
                "conditions": [
                    {
                        "metric": "service_p99_latency",
                        "operator": ">",
                        "value": 2000,
                        "duration": "3m",
                    }
                ],
            },
            {
                "name": "rollback-deployment",
                "description": "Rollback failed deployment",
                "conditions": [
                    {
                        "metric": "deployment_error_rate",
                        "operator": ">",
                        "value": 0.1,
                        "duration": "2m",
                    }
                ],
            },
        ]
    }


# ------------------------------
# NEW: Approvals API (Human-in-the-loop)
# ------------------------------
@app.get("/api/approvals", response_model=List[ApprovalItem])
async def get_pending_approvals() -> List[ApprovalItem]:
    """
    Список инцидентов, которые находятся в статусе 'pending_approval'
    и ждут решения SRE.
    """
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
    """
    Принять решение по инциденту, требующему manual_approval.
    - approve: дергаем Remediation Controller /api/remediate
    - reject: помечаем инцидент как 'rejected'
    """
    # 1. Проверяем, что инцидент существует и достаём playbook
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
    status = rec["status"]

    if body.decision == "approve":
        if not playbook:
            raise HTTPException(
                status_code=400,
                detail="Incident has no remediation_playbook configured",
            )

        # 2. Отправляем запрос в Remediation Controller
        try:
            resp = requests.post(
                f"{REMEDIATION_URL.rstrip('/')}/api/remediate",
                json={"incident_id": incident_id, "playbook": playbook},
                headers={
                    "X-Role": "sre",        # проходит RBAC в Go сервисе
                    "X-User-ID": "webui",   # можно расширить до реального пользователя
                },
                timeout=10,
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

        # Optionally можно обновить статус в Neo4j сразу:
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
            "controller_response": resp.json() if resp.headers.get("content-type", "").startswith("application/json") else resp.text,
        }

    # decision == "reject"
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

    return {
        "status": "rejected",
        "incident_id": incident_id,
    }

# ==== CloudEvents-compatible Incident Export ====
from pydantic import BaseModel as PydanticBase, Field
from typing import Optional, Dict, Any

class CloudEvent(PydanticBase):
    specversion: str = Field(default="1.0")
    type: str
    source: str
    id: str
    time: Optional[str] = None
    datacontenttype: Optional[str] = "application/json"
    data: Optional[Dict[str, Any]] = None


@app.get("/api/incidents/export/cloudevents")
def export_incidents_cloudevents(limit: int = 100):
    """
    Экспортирует последние инциденты в формате CloudEvents v1.0.
    Работает с текущей схемой otel.incidents: id, type, severity, status, confidence, timestamp, resolved_at, description.
    """
    sql = f"""
        SELECT
          id,
          description,
          severity,
          status,
          timestamp,
          resolved_at
        FROM otel.incidents
        ORDER BY timestamp DESC
        LIMIT {limit}
        FORMAT JSON
    """
    try:
        rows = ch_query(sql)
        events = []
        for row in rows:
            incident_id = row["id"]
            title = row["description"]
            severity = row["severity"]
            status = row["status"]
            started_at = row["timestamp"]
            resolved_at = row.get("resolved_at")

            data = {
                "incident_id": incident_id,
                "title": title,
                "severity": severity,
                "status": status,
                "started_at": started_at,
                "resolved_at": resolved_at,
                "affected_services": [],
                "root_cause": None,
            }

            ce = CloudEvent(
                type="dev.aiops.incident",
                source="https://aiops.local/incidents",
                id=incident_id,
                time=str(started_at),
                data=data,
            )
            events.append(ce.model_dump(exclude_none=True))

        return {"specversion": "1.0", "count": len(events), "events": events}
    except Exception as e:
        logger.error(f"CloudEvents export error: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/incidents/schema")
def get_incident_schema():
    """
    Возвращает JSON Schema для инцидентов (для валидации и обмена данными).
    """
    schema = {
        "$schema": "http://json-schema.org/draft-07/schema#",
        "title": "AIOps Incident",
        "type": "object",
        "properties": {
            "incident_id": {"type": "string"},
            "title": {"type": "string"},
            "severity": {"type": "string", "enum": ["critical", "high", "medium", "low"]},
            "status": {"type": "string", "enum": ["open", "investigating", "resolved", "closed"]},
            "started_at": {"type": "string", "format": "date-time"},
            "resolved_at": {"type": ["string", "null"], "format": "date-time"},
            "affected_services": {"type": "array", "items": {"type": "string"}},
            "root_cause": {"type": ["string", "null"]},
        },
        "required": ["incident_id", "title", "severity", "status", "started_at"],
    }
    return schema


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
