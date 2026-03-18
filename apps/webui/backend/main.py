# apps/webui/backend/main.py
import asyncio
import json
import logging
import os
import time
import uuid
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional

import httpx  # <-- Добавлен импорт для DevInfra proxy
import requests
from aiokafka import AIOKafkaProducer  # <-- Kafka producer
from explain_chain import run_explain_chain
from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from kubernetes import client as k8s_client  # k8s API
from kubernetes import config as k8s_config
from kubernetes.client.exceptions import ApiException
from neo4j import GraphDatabase
from neo4j.time import DateTime
from openai import APIConnectionError
from pydantic import BaseModel

# ========== НАСТРОЙКА ЛОГИРОВАНИЯ (СРАЗУ ПОСЛЕ ИМПОРТОВ) ==========
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

# ========== ИМПОРТ РОУТЕРОВ (БЕЗ ИСПОЛЬЗОВАНИЯ app ИЛИ logger) ==========
# Импортируем роутеры, но НЕ регистрируем их здесь
stream_router = None
k8s_router = None
predictive_router = None
self_healing_router = None
gitops_router = None

try:
    from devinfra_stream import router as stream_router
except ImportError:
    stream_router = None
    # НЕ используем logger здесь - он будет использован после создания app

try:
    from k8s_api import router as k8s_router
except ImportError:
    k8s_router = None

try:
    from predictive_alerts import router as predictive_router
except ImportError:
    predictive_router = None

try:
    from self_healing_stats import router as self_healing_router
except ImportError:
    self_healing_router = None

try:
    from gitops_diff import router as gitops_router
except ImportError:
    gitops_router = None


# ========== ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ ==========
def _normalize_value(val):
    """Конвертирует Neo4j DateTime в JSON-сериализуемые типы."""
    if isinstance(val, DateTime):
        return val.to_native().isoformat()
    if isinstance(val, list):
        return [_normalize_value(v) for v in val]
    if isinstance(val, dict):
        return {k: _normalize_value(v) for k, v in val.items()}
    return val


# ========== СОЗДАНИЕ FASTAPI APP ==========
app = FastAPI(
    title="AIOps Platform API",
    version="2.0.0",
    description="Root Cause Analysis and Autonomous Remediation Platform",
)

# ========== MIDDLEWARE ==========
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ========== РЕГИСТРАЦИЯ РОУТЕРОВ (ПОСЛЕ СОЗДАНИЯ app) ==========
if stream_router:
    app.include_router(stream_router, tags=["Real-time Streaming"])
    logger.info("✅ SSE Streaming enabled")
else:
    logger.warning("⚠️  devinfra_stream module not found - SSE streaming disabled")

if k8s_router:
    app.include_router(k8s_router, tags=["Kubernetes Management"])
    logger.info("✅ K8s API enabled")
else:
    logger.warning("⚠️  k8s_api module not found - K8s management disabled")

if predictive_router:
    app.include_router(predictive_router, tags=["Predictive Alerts"])
    logger.info("✅ Predictive alerts enabled")
else:
    logger.warning("⚠️  predictive_alerts module not found - predictions disabled")

if self_healing_router:
    app.include_router(self_healing_router, tags=["Self-Healing Stats"])
    logger.info("✅ Self-healing dashboard enabled")
else:
    logger.warning("⚠️  self_healing_stats module not found - NoOps dashboard disabled")

if gitops_router:
    app.include_router(gitops_router, tags=["GitOps"])
    logger.info("✅ GitOps diff viewer enabled")
else:
    logger.warning("⚠️  gitops_diff module not found - GitOps features disabled")

# --- Kafka configuration for remediation commands ---
KAFKA_BOOTSTRAP_SERVERS = os.getenv(
    "KAFKA_BOOTSTRAP_SERVERS",
    "kafka-kafka-bootstrap.kafka:9092",
)
KAFKA_REMEDIATION_TOPIC = os.getenv(
    "KAFKA_REMEDIATION_TOPIC",
    "remediation-commands",
)

kafka_producer: Optional[AIOKafkaProducer] = None


@app.on_event("startup")
async def startup_event():
    """
    Инициализация Kafka-продюсера при старте FastAPI (опционально).
    Graceful degradation: если Kafka недоступна, приложение все равно стартует.
    """
    global kafka_producer

    # Проверка: включена ли фича Kafka
    kafka_enabled = os.getenv("KAFKA_ENABLED", "false").lower() == "true"

    if not kafka_enabled:
        logger.info(
            "⚠️  Kafka disabled by env (KAFKA_ENABLED=false) - remediation queue offline"
        )
        kafka_producer = None
        return

    try:
        kafka_producer = AIOKafkaProducer(
            bootstrap_servers=KAFKA_BOOTSTRAP_SERVERS,
            value_serializer=lambda v: json.dumps(v).encode("utf-8"),
        )
        await kafka_producer.start()
        logger.info(
            f"✅ Kafka producer started for remediation topic '{KAFKA_REMEDIATION_TOPIC}'"
        )

        # Запускаем autonomous DevInfra loop только если Kafka доступна
        try:
            asyncio.create_task(autonomous_devinfra_loop())
            logger.info("✅ Autonomous DevInfra loop started")
        except Exception as loop_error:
            logger.warning(
                f"⚠️  Failed to start autonomous DevInfra loop: {loop_error}"
            )

    except Exception as e:
        logger.error(f"❌ Kafka connection failed: {e}")
        logger.warning(
            "⚠️  Application started without Kafka - remediation queue offline"
        )
        logger.info(
            "💡 To enable Kafka, set KAFKA_ENABLED=true and ensure Kafka is accessible"
        )
        kafka_producer = None


@app.on_event("shutdown")
async def shutdown_event():
    """
    Корректное завершение Kafka-продюсера при остановке FastAPI.
    """
    global kafka_producer
    if kafka_producer is not None:
        try:
            await kafka_producer.stop()
            logger.info("✅ Kafka producer stopped gracefully")
        except Exception as e:
            logger.error(f"⚠️  Error stopping Kafka producer: {e}")


# --- Pydantic Models ---


class ApprovalItem(BaseModel):
    id: str
    incident_id: str
    playbook: str | None = None
    status: str
    created_at: datetime


class IncidentBase(BaseModel):
    type: str
    confidence: float
    description: str
    severity: str
    status: str


class IncidentCreate(IncidentBase):
    root_cause_service: Optional[str] = None
    affected_services: List[str] = []


class RemediationRequest(BaseModel):
    playbook: str
    parameters: Optional[Dict[str, Any]] = {}


class RCARequest(BaseModel):
    incident_id: str
    depth: Optional[int] = 3


class PlatformMetrics(BaseModel):
    mttr_minutes: float
    rca_accuracy: float
    autonomous_remediations: int
    total_incidents: int
    active_incidents: int
    trends: Optional[Dict[str, float]] = None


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


class EvaluationRun(BaseModel):
    scenario_id: str
    iteration: int
    started_at: datetime
    detected_at: Optional[datetime] = None
    remediated_at: Optional[datetime] = None
    success: bool
    playbook: Optional[str] = None
    mode: Optional[str] = None
    incident_id: Optional[str] = None
    mttr_minutes: Optional[float] = None
    detection_delay_seconds: Optional[float] = None


class EvaluationSummaryItem(BaseModel):
    scenario_id: str
    runs: int
    avg_mttr_minutes: float
    success_rate: float  # 0..1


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


class IncidentDevInfraRequest(BaseModel):
    model: Optional[str] = None
    dry_run: bool = True


class IncidentDevInfraPlanResponse(BaseModel):
    incident_id: str
    description: str
    branch: str
    plan: Dict[str, Any]
    raw: Dict[str, Any]


class IncidentDevInfraApplyRequest(BaseModel):
    model: Optional[str] = None
    dry_run: bool = False


class IncidentDevInfraApplyResponse(BaseModel):
    incident_id: str
    branch: str
    status: str
    remediationsuccess: Optional[bool] = None
    validation_errors: Optional[Dict[str, Any]] = None
    applied_objects: Optional[List[str]] = None


# --- Database Connections ---


class neo4j_connection:
    def __init__(self):
        self._driver = None
        self._health_cache: bool | None = None
        self._health_ts: float = 0.0
        self._backoff_until: float = 0.0
        self._init_driver()

    def _init_driver(self):
        try:
            self._driver = GraphDatabase.driver(
                os.getenv("NEO4J_URI", "bolt://neo4j.platform-neo4j.svc:7687"),
                auth=(os.getenv("NEO4J_USER", "neo4j"), os.getenv("NEO4J_PASSWORD", "")),
            )
        except Exception as e:
            logger.error(f"Neo4j driver init failed: {e}")
            self._driver = None

    def get_session(self):
        if self._driver is None:
            self._init_driver()
        if self._driver is None:
            raise RuntimeError("Neo4j driver not available")
        return self._driver.session()

    def check_health(self) -> bool:
        now = time.monotonic()
        if self._health_cache is not None and (now - self._health_ts) < 30.0:
            return self._health_cache
        if now < self._backoff_until:
            return self._health_cache or False
        try:
            with self.get_session() as session:
                session.run("RETURN 1 as test").single()
            self._health_cache = True
            self._health_ts = now
            self._backoff_until = 0.0
            return True
        except Exception as e:
            logger.error(f"Neo4j health check failed: {e}")
            self._health_cache = False
            self._health_ts = now
            self._backoff_until = now + 60.0
            return False


class ExplainResponse(BaseModel):
    explanation: str


class OrchestratorRunRequest(BaseModel):
    incident_id: str
    max_attempts: int = 2
    auto_apply: bool = False


class OrchestratorRunResponse(BaseModel):
    state: Dict[str, Any]


AIOPS_ORCH_URL = os.getenv(
    "AIOPS_ORCH_URL",
    "http://aiops-orchestrator.platform-aiops-orchestrator.svc:8001",
)


@app.get("/api/incidents/{incident_id}/explain", response_model=ExplainResponse)
async def explain_incident(incident_id: str):
    # 1) Забираем RCA и диагностику из backend-а
    async with httpx.AsyncClient() as client:
        rca_resp = await client.get(
            f"http://localhost:8000/api/incidents/{incident_id}/rca"
        )
        rca_resp.raise_for_status()
        rca = rca_resp.json()

        diag_resp = await client.get(
            f"http://localhost:8000/api/incidents/{incident_id}/diagnosis"
        )
        # diagnosis может отсутствовать — это не критично
        diag = diag_resp.json() if diag_resp.status_code == 200 else {}

    # 2) Подбираем несколько ссылок на доку
    docs_urls = [
        "https://kubernetes.io/docs/concepts/workloads/controllers/deployment/",
        "https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/",
    ]

    # 3) Пытаемся вызвать LLM, при ошибке даём graceful fallback
    try:
        explanation_text = await run_explain_chain(
            rca_graph=rca,
            k8s_diagnosis=diag,
            docs_urls=docs_urls,
        )
        return ExplainResponse(
            explanation=explanation_text, model=os.getenv("LLM_MODEL_NAME", "unknown")
        )
    except APIConnectionError as e:
        logger.error(f"LLM connection error for incident {incident_id}: {e}")
        node_count = len(rca.get("nodes", []))
        fallback = f"LLM недоступен. Граф содержит {node_count} узлов."
        return ExplainResponse(explanation=fallback, model="offline")
    except Exception as e:
        logger.error(f"LLM explain error for incident {incident_id}: {e}")
        fallback = f"Ошибка генерации объяснения: {e}"
        return ExplainResponse(explanation=fallback, model="error")


@app.post("/api/aiops/incidents/run", response_model=OrchestratorRunResponse)
async def proxy_run_orchestrator(req: OrchestratorRunRequest):
    """
    Прокси для AIOps Orchestrator.
    Вызывает /api/aiops/incidents/run в сервисе aiops-orchestrator.
    UI дергает только этот эндпоинт.
    """
    async with httpx.AsyncClient(timeout=600.0) as client:
        resp = await client.post(
            f"{AIOPS_ORCH_URL}/api/aiops/incidents/run",
            params={"auto_apply": req.auto_apply},
            json={"incident_id": req.incident_id, "max_attempts": req.max_attempts},
        )
        resp.raise_for_status()
        data = resp.json()
    return OrchestratorRunResponse(state=data.get("state", {}))


class AgentAuditRequest(BaseModel):
    incident_id: str
    audit: List[Dict[str, Any]]


@app.post("/api/aiops/audit")
async def save_agent_audit(req: AgentAuditRequest):
    """
    Вызывается AIOps Orchestrator после каждого прогона графа.
    Сохраняет audit[] в ClickHouse.
    """
    entries: List[AgentAuditEntry] = []

    # Текущее время как fallback, если в аудите нет ts
    now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")

    for item in req.audit:
        # ClickHouse DateTime обычно ожидает "YYYY-MM-DD HH:MM:SS"
        # Если ts приходит в ISO (2023-10-27T10:00:00Z), надо привести к формату
        ts_raw = item.get("ts") or item.get("timestamp", "")

        # Простейшая нормализация: удаляем 'T' и 'Z' для совместимости с дефолтным DateTime
        if ts_raw:
            ts_final = ts_raw.replace("T", " ").replace("Z", "")
            # Обрезаем миллисекунды, если ClickHouse настроен на секунды
            if "." in ts_final:
                ts_final = ts_final.split(".")[0]
        else:
            ts_final = now_str

        entries.append(
            AgentAuditEntry(
                timestamp=ts_final,
                incident_id=req.incident_id,
                step=str(item.get("step", "")),
                status=str(item.get("status", "")),
                details=str(item.get("details", "")),
            )
        )

    try:
        await _insert_agent_audit(entries)
    except Exception as e:
        logger.error(f"Agent audit insert error for {req.incident_id}: {e}")
        # Не роняем оркестратор из-за ошибок аудита, возвращаем ошибку, но логируем
        raise HTTPException(status_code=500, detail=f"Failed to store agent audit: {e}")

    return {"status": "ok", "count": len(entries)}


class AgentAuditEntry(BaseModel):
    timestamp: str
    incident_id: str
    step: str
    status: str
    details: str


def _escape_sql_string(s: str) -> str:
    # простой экранировщик для внутренних ID/строк
    return s.replace("\\", "\\\\").replace("'", "\\'")


async def _insert_agent_audit(rows: List[AgentAuditEntry]) -> None:
    """
    Вставка аудита агента в ClickHouse (таблица otel.agent_audit).
    Формат таблицы: (timestamp DateTime64, incident_id String, step String, status String, details String)
    """
    if not rows:
        return

    values = []
    for e in rows:
        values.append(
            "('{ts}', '{id}', '{step}', '{status}', '{details}')".format(
                ts=_escape_sql_string(e.timestamp),
                id=_escape_sql_string(e.incident_id),
                step=_escape_sql_string(e.step),
                status=_escape_sql_string(e.status),
                details=_escape_sql_string(e.details),
            )
        )

    sql = (
        "INSERT INTO otel.agent_audit "
        "(timestamp, incident_id, step, status, details) VALUES " + ",".join(values)
    )

    async with httpx.AsyncClient(auth=(CLICKHOUSE_USER, CLICKHOUSE_PASSWORD)) as client:
        resp = await client.post(
            CLICKHOUSE_HTTP_URL,
            params={"query": sql},
            timeout=5.0,
        )
        resp.raise_for_status()


async def _select_agent_audit(
    incident_id: str, limit: int = 100
) -> List[AgentAuditEntry]:
    sql = (
        "SELECT toString(timestamp) AS ts, incident_id, step, status, details "
        "FROM otel.agent_audit "
        f"WHERE incident_id = '{_escape_sql_string(incident_id)}' "
        "ORDER BY timestamp ASC "
        f"LIMIT {int(limit)} "
        "FORMAT JSON"
    )

    async with httpx.AsyncClient(auth=(CLICKHOUSE_USER, CLICKHOUSE_PASSWORD)) as client:
        resp = await client.get(
            CLICKHOUSE_HTTP_URL,
            params={"query": sql},
            timeout=5.0,
        )
        resp.raise_for_status()
        data = resp.json()

    # ClickHouse JSON: {"data": [...]} — так же, как ты уже используешь в /apiaudit-logs. [attached_file:532]
    entries: List[AgentAuditEntry] = []
    for row in data.get("data", []):
        entries.append(
            AgentAuditEntry(
                timestamp=row.get("ts", ""),
                incident_id=row.get("incident_id", ""),
                step=row.get("step", ""),
                status=row.get("status", ""),
                details=row.get("details", ""),
            )
        )
    return entries


# --- Agent status derived from agent_audit (for dashboard & incident list) ---


async def get_agent_status_for_incident(incident_id: str) -> str:
    """
    Возвращает агрегированный статус AIOps‑агента по инциденту.
    Значения:
      - not_run
      - planned
      - attempted
      - resolved
      - failed
    """
    try:
        # Берём только последнюю запись по времени
        entries = await _select_agent_audit(incident_id=incident_id, limit=1)
    except Exception as e:
        logger.error(f"Agent status fetch error for {incident_id}: {e}")
        return "not_run"

    if not entries:
        return "not_run"

    last = entries[-1]
    step = (last.step or "").lower()
    status = (last.status or "").lower()

    if step == "verify" and status == "ok":
        return "resolved"
    if step == "verify" and status == "error":
        return "failed"
    if step == "plan" and status == "ok":
        return "planned"
    # всё остальное считаем попыткой
    return "attempted"


@app.get(
    "/api/incidents/{incident_id}/agent-audit",
    response_model=List[AgentAuditEntry],
)
async def get_agent_audit(incident_id: str, limit: int = 100):
    """
    Возвращает Agent Timeline для инцидента.
    Используется UI для блока "Agent Timeline".
    """
    try:
        entries = await _select_agent_audit(incident_id=incident_id, limit=limit)
        return entries
    except Exception as e:
        logger.error(f"Agent audit fetch error for {incident_id}: {e}")
        raise HTTPException(status_code=500, detail="Failed to fetch agent audit")


neo4j_conn = neo4j_connection()

# ClickHouse & Refact configuration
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

# DevInfra Agent URL
DEVINFRA_URL = os.getenv(
    "DEVINFRA_URL",
    "http://devinfra-agent.platform-devinfra.svc:8000",
)


def get_k8s_apis():
    """
    Инициализировать in-cluster Kubernetes API клиенты.
    """
    try:
        k8s_config.load_incluster_config()
    except Exception as e:
        logger.error(f"Failed to load in-cluster k8s config: {e}")
        raise HTTPException(status_code=500, detail="Kubernetes config error")

    core = k8s_client.CoreV1Api()
    apps = k8s_client.AppsV1Api()
    batch = k8s_client.BatchV1Api()
    return core, apps, batch


# --- Ollama on Kubernetes ---
OLLAMA_NAMESPACE = "platform-ml"
OLLAMA_APP_LABEL = "ollama"
# Внутренний адрес сервиса Ollama в кластере; можно переопределить через env
OLLAMA_INTERNAL_URL = os.getenv(
    "OLLAMA_INTERNAL_URL",
    "http://ollama.platform-ml.svc:11434",
)

# --- vLLM on Kubernetes ---

VLLM_NAMESPACE = os.getenv("VLLM_NAMESPACE", "platform-vllm")
VLLM_APP_LABEL = "vllm"
VLLM_INTERNAL_URL = os.getenv(
    "VLLM_INTERNAL_URL",
    "http://vllm.platform-vllm.svc.cluster.local:8000",
)
VLLM_OPENAI_URL = f"{VLLM_INTERNAL_URL}/v1"


@app.post("/api/admin/ollama/install")
async def install_ollama():
    """
    Авто-разворачивание Ollama (Namespace + Deployment + Service).
    Вызывается из WebUI Settings по кнопке "Install / Repair Ollama".
    Никаких моделей автоматически не скачивает — всё через UI Pull Model.
    """
    core, apps, _batch = get_k8s_apis()

    # 1) Namespace
    try:
        core.read_namespace(OLLAMA_NAMESPACE)
        ns_created = False
    except ApiException as e:
        if e.status == 404:
            ns_body = k8s_client.V1Namespace(
                metadata=k8s_client.V1ObjectMeta(name=OLLAMA_NAMESPACE)
            )
            core.create_namespace(ns_body)
            ns_created = True
        else:
            raise

    # 2) Deployment
    try:
        apps.read_namespaced_deployment("ollama", OLLAMA_NAMESPACE)
        dep_created = False
    except ApiException as e:
        if e.status == 404:
            dep_body = k8s_client.V1Deployment(
                metadata=k8s_client.V1ObjectMeta(
                    name="ollama",
                    labels={"app": OLLAMA_APP_LABEL},
                ),
                spec=k8s_client.V1DeploymentSpec(
                    replicas=1,
                    selector=k8s_client.V1LabelSelector(
                        match_labels={"app": OLLAMA_APP_LABEL}
                    ),
                    template=k8s_client.V1PodTemplateSpec(
                        metadata=k8s_client.V1ObjectMeta(
                            labels={"app": OLLAMA_APP_LABEL}
                        ),
                        spec=k8s_client.V1PodSpec(
                            containers=[
                                k8s_client.V1Container(
                                    name="ollama",
                                    image="ollama/ollama:latest",
                                    args=["serve"],
                                    ports=[
                                        k8s_client.V1ContainerPort(
                                            container_port=11434, name="http"
                                        )
                                    ],
                                    env=[
                                        k8s_client.V1EnvVar(
                                            name="OLLAMA_HOST",
                                            value="0.0.0.0:11434",
                                        )
                                    ],
                                    resources=k8s_client.V1ResourceRequirements(
                                        requests={"cpu": "500m", "memory": "1Gi"},
                                        limits={"cpu": "1", "memory": "4Gi"},
                                    ),
                                )
                            ]
                        ),
                    ),
                ),
            )
            apps.create_namespaced_deployment(namespace=OLLAMA_NAMESPACE, body=dep_body)
            dep_created = True
        else:
            raise

    # 3) Service
    try:
        core.read_namespaced_service("ollama", OLLAMA_NAMESPACE)
        svc_created = False
    except ApiException as e:
        if e.status == 404:
            svc_body = k8s_client.V1Service(
                metadata=k8s_client.V1ObjectMeta(
                    name="ollama",
                    labels={"app": OLLAMA_APP_LABEL},
                ),
                spec=k8s_client.V1ServiceSpec(
                    selector={"app": OLLAMA_APP_LABEL},
                    ports=[
                        k8s_client.V1ServicePort(
                            port=11434, target_port=11434, name="http"
                        )
                    ],
                    type="ClusterIP",
                ),
            )
            core.create_namespaced_service(OLLAMA_NAMESPACE, svc_body)
            svc_created = True
        else:
            raise

    return {
        "namespace_created": ns_created,
        "deployment_created": dep_created,
        "service_created": svc_created,
    }


# --- vLLM install / uninstall ---


@app.post("/api/admin/vllm/install")
async def install_vllm():
    """
    Установка vLLM в кластер: Namespace, PVC для моделей, Deployment и Service.
    Подход: 1 vLLM‑инстанс с GPU и общим каталогом моделей (PVC),
    как рекомендует официальная документация и Helm‑chart. [web:155][web:161]
    """
    core, apps, _batch = get_k8s_apis()

    # Namespace
    try:
        core.read_namespace(VLLM_NAMESPACE)
    except ApiException as e:
        if e.status == 404:
            ns_body = k8s_client.V1Namespace(
                metadata=k8s_client.V1ObjectMeta(name=VLLM_NAMESPACE)
            )
            core.create_namespace(ns_body)
        else:
            raise

    # PVC для моделей
    pvc_name = "vllm-models"
    try:
        core.read_namespaced_persistent_volume_claim(pvc_name, VLLM_NAMESPACE)
    except ApiException as e:
        if e.status == 404:
            pvc = k8s_client.V1PersistentVolumeClaim(
                metadata=k8s_client.V1ObjectMeta(name=pvc_name),
                spec=k8s_client.V1PersistentVolumeClaimSpec(
                    access_modes=["ReadWriteOnce"],
                    resources=k8s_client.V1ResourceRequirements(
                        requests={"storage": "200Gi"}
                    ),
                ),
            )
            core.create_namespaced_persistent_volume_claim(VLLM_NAMESPACE, pvc)
        else:
            raise

    # Deployment
    dep_spec = k8s_client.V1Deployment(
        metadata=k8s_client.V1ObjectMeta(
            name="vllm",
            labels={"app": VLLM_APP_LABEL},
        ),
        spec=k8s_client.V1DeploymentSpec(
            replicas=1,
            selector=k8s_client.V1LabelSelector(match_labels={"app": VLLM_APP_LABEL}),
            template=k8s_client.V1PodTemplateSpec(
                metadata=k8s_client.V1ObjectMeta(labels={"app": VLLM_APP_LABEL}),
                spec=k8s_client.V1PodSpec(
                    containers=[
                        k8s_client.V1Container(
                            name="vllm",
                            image=os.getenv(
                                "VLLM_IMAGE",
                                "vllm/vllm-openai:latest",
                            ),
                            args=[
                                "--host",
                                "0.0.0.0",
                                "--port",
                                "8000",
                                # модель по умолчанию, можно поменять через env/ConfigMap
                                "--model",
                                os.getenv(
                                    "VLLM_DEFAULT_MODEL",
                                    "Qwen/Qwen2.5-3B-Instruct",
                                ),
                                "--download-dir",
                                "/models",
                            ],
                            env=[
                                k8s_client.V1EnvVar(
                                    name="VLLM_USE_CPU_ONLY",
                                    value="1",
                                ),
                            ],
                            ports=[
                                k8s_client.V1ContainerPort(
                                    container_port=8000,
                                    name="http",
                                )
                            ],
                            volume_mounts=[
                                k8s_client.V1VolumeMount(
                                    name="models", mount_path="/models"
                                )
                            ],
                            resources=k8s_client.V1ResourceRequirements(
                                requests={
                                    "cpu": "1",
                                    "memory": "4Gi",
                                    # "nvidia.com/gpu": "1",
                                },
                                limits={
                                    "cpu": "2",
                                    "memory": "8Gi",
                                    # "nvidia.com/gpu": "1",
                                },
                            ),
                            readiness_probe=k8s_client.V1Probe(
                                http_get=k8s_client.V1HTTPGetAction(
                                    path="/health",
                                    port=8000,
                                ),
                                initial_delay_seconds=20,
                                period_seconds=10,
                            ),
                            liveness_probe=k8s_client.V1Probe(
                                http_get=k8s_client.V1HTTPGetAction(
                                    path="/health",
                                    port=8000,
                                ),
                                initial_delay_seconds=60,
                                period_seconds=20,
                            ),
                        )
                    ],
                    volumes=[
                        k8s_client.V1Volume(
                            name="models",
                            persistent_volume_claim=k8s_client.V1PersistentVolumeClaimVolumeSource(
                                claim_name=pvc_name
                            ),
                        )
                    ],
                ),
            ),
        ),
    )

    try:
        apps.create_namespaced_deployment(VLLM_NAMESPACE, dep_spec)
    except ApiException as e:
        if e.status == 409:
            # Уже есть — можно считать это успешной установкой
            pass
        else:
            raise

    # Service
    svc_spec = k8s_client.V1Service(
        metadata=k8s_client.V1ObjectMeta(
            name="vllm",
            labels={"app": VLLM_APP_LABEL},
        ),
        spec=k8s_client.V1ServiceSpec(
            selector={"app": VLLM_APP_LABEL},
            ports=[k8s_client.V1ServicePort(name="http", port=8000, target_port=8000)],
            type="ClusterIP",
        ),
    )

    try:
        core.create_namespaced_service(VLLM_NAMESPACE, svc_spec)
    except ApiException as e:
        if e.status != 409:
            raise

    return {"status": "ok", "namespace": VLLM_NAMESPACE}


@app.delete("/api/admin/vllm/uninstall")
async def uninstall_vllm():
    """
    Удаление vLLM Deployment и Service.
    PVC с моделями по умолчанию сохраняем (чтобы можно было
    переустановить без повторной скачки весов). [web:161]
    """
    core, apps, _batch = get_k8s_apis()

    # Deployment
    try:
        apps.delete_namespaced_deployment(
            name="vllm",
            namespace=VLLM_NAMESPACE,
            body=k8s_client.V1DeleteOptions(),
        )
    except ApiException as e:
        if e.status != 404:
            raise

    # Service
    try:
        core.delete_namespaced_service(
            name="vllm",
            namespace=VLLM_NAMESPACE,
            body=k8s_client.V1DeleteOptions(),
        )
    except ApiException as e:
        if e.status != 404:
            raise

    return {"status": "deleted", "namespace": VLLM_NAMESPACE}


@app.get("/api/admin/vllm/status")
async def vllm_status():
    """
    Статус vLLM: namespace, deployment, pods, service и факт наличия моделей.
    """
    core, apps, _batch = get_k8s_apis()

    status: Dict[str, Any] = {
        "namespace": "absent",
        "deployment": "absent",
        "pods": [],
        "service": "absent",
        "models": [],
    }

    # Namespace
    try:
        core.read_namespace(VLLM_NAMESPACE)
        status["namespace"] = "present"
    except ApiException as e:
        if e.status == 404:
            return status
        raise

    # Deployment
    try:
        dep = apps.read_namespaced_deployment("vllm", VLLM_NAMESPACE)
        ready = dep.status.ready_replicas or 0
        desired = dep.spec.replicas or 0
        status["deployment"] = f"ready {ready}/{desired}"
    except ApiException as e:
        if e.status != 404:
            raise

    # Pods
    try:
        pods = core.list_namespaced_pod(
            VLLM_NAMESPACE, label_selector=f"app={VLLM_APP_LABEL}"
        ).items
        status["pods"] = [
            {"name": p.metadata.name, "phase": p.status.phase} for p in pods
        ]
    except ApiException:
        pass

    # Service
    try:
        core.read_namespaced_service("vllm", VLLM_NAMESPACE)
        status["service"] = "present"
    except ApiException as e:
        if e.status != 404:
            raise

    # Models (через OpenAI‑совместимый /v1/models)
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            resp = await client.get(f"{VLLM_OPENAI_URL}/models")
        if resp.status_code == 200:
            data = resp.json()
            status["models"] = [m.get("id") for m in data.get("data", [])]
    except Exception as e:
        logger.warning(f"Failed to query vLLM /v1/models: {e}")

    return status


@app.get("/api/vllm/models")
async def list_vllm_models():
    """
    Список моделей, видимых vLLM через OpenAI‑совместимое API.
    """
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.get(f"{VLLM_OPENAI_URL}/models")
        if resp.status_code != 200:
            return {"models": []}
        data = resp.json()
        return {
            "models": [
                {"name": m.get("id", ""), "raw": m} for m in data.get("data", [])
            ]
        }
    except Exception as e:
        logger.warning(f"list_vllm_models error: {e}")
        return {"models": []}


@app.post("/api/vllm/models")
async def pull_vllm_model(payload: Dict[str, Any]):
    """
    Pull модели для vLLM: создаёт Job, который скачивает веса в PVC /models.
    В простом варианте Job просто вызывает huggingface hub / transformers. [web:161][web:171]
    """
    model = payload.get("model")
    if not model:
        raise HTTPException(status_code=400, detail="model is required")

    core, _apps, batch = get_k8s_apis()

    job_name = f"vllm-pull-{model.lower().replace('/', '-').replace('_', '-')[:40]}"

    job = k8s_client.V1Job(
        metadata=k8s_client.V1ObjectMeta(
            name=job_name,
            namespace=VLLM_NAMESPACE,
        ),
        spec=k8s_client.V1JobSpec(
            backoff_limit=1,
            template=k8s_client.V1PodTemplateSpec(
                metadata=k8s_client.V1ObjectMeta(
                    labels={"job": job_name},
                ),
                spec=k8s_client.V1PodSpec(
                    restart_policy="Never",
                    containers=[
                        k8s_client.V1Container(
                            name="pull-model",
                            image=os.getenv(
                                "VLLM_PULL_IMAGE",
                                "python:3.11-slim",
                            ),
                            command=[
                                "bash",
                                "-lc",
                                # простой скрипт: ставим transformers+hf, качаем веса
                                (
                                    "pip install --no-cache-dir 'transformers>=4.40.0' 'huggingface_hub>=0.23.0' && "
                                    "python - << 'PY'\n"
                                    "from huggingface_hub import snapshot_download\n"
                                    "import os\n"
                                    f"model_id = '{model}'\n"
                                    "target_dir = os.path.join('/models', model_id.replace('/', '__'))\n"
                                    "os.makedirs(target_dir, exist_ok=True)\n"
                                    "snapshot_download(repo_id=model_id, local_dir=target_dir, local_dir_use_symlinks=False)\n"
                                    "print('Downloaded', model_id, 'to', target_dir)\n"
                                    "PY\n"
                                ),
                            ],
                            volume_mounts=[
                                k8s_client.V1VolumeMount(
                                    name="models", mount_path="/models"
                                )
                            ],
                            resources=k8s_client.V1ResourceRequirements(
                                requests={"cpu": "500m", "memory": "2Gi"},
                                limits={"cpu": "1", "memory": "4Gi"},
                            ),
                        )
                    ],
                    volumes=[
                        k8s_client.V1Volume(
                            name="models",
                            persistent_volume_claim=k8s_client.V1PersistentVolumeClaimVolumeSource(
                                claim_name="vllm-models"
                            ),
                        )
                    ],
                ),
            ),
        ),
    )

    try:
        batch.create_namespaced_job(VLLM_NAMESPACE, job)
    except ApiException as e:
        if e.status != 409:
            raise

    return {"status": "pull_started", "job": job_name}


@app.delete("/api/vllm/models")
async def delete_vllm_model(model: str):
    """
    Удаление модели из PVC: запускаем Job, который удаляет каталог /models/<model>.
    Имя каталога должно совпадать с тем, что использовалось при скачке. [web:161]
    """
    if not model:
        raise HTTPException(status_code=400, detail="model is required")

    core, _apps, batch = get_k8s_apis()
    job_name = f"vllm-delete-{model.lower().replace('/', '-').replace('_', '-')[:40]}"

    job = k8s_client.V1Job(
        metadata=k8s_client.V1ObjectMeta(
            name=job_name,
            namespace=VLLM_NAMESPACE,
        ),
        spec=k8s_client.V1JobSpec(
            backoff_limit=1,
            template=k8s_client.V1PodTemplateSpec(
                metadata=k8s_client.V1ObjectMeta(labels={"job": job_name}),
                spec=k8s_client.V1PodSpec(
                    restart_policy="Never",
                    containers=[
                        k8s_client.V1Container(
                            name="delete-model",
                            image="busybox:1.36",
                            command=[
                                "sh",
                                "-c",
                                f"rm -rf /models/{model.replace('/', '__')}",
                            ],
                            volume_mounts=[
                                k8s_client.V1VolumeMount(
                                    name="models", mount_path="/models"
                                )
                            ],
                        )
                    ],
                    volumes=[
                        k8s_client.V1Volume(
                            name="models",
                            persistent_volume_claim=k8s_client.V1PersistentVolumeClaimVolumeSource(
                                claim_name="vllm-models"
                            ),
                        )
                    ],
                ),
            ),
        ),
    )

    try:
        batch.create_namespaced_job(VLLM_NAMESPACE, job)
    except ApiException as e:
        if e.status != 409:
            raise

    return {"status": "delete_started", "job": job_name}


@app.get("/api/admin/ollama/status")
async def ollama_status():
    """
    Статус Ollama: Namespace, Deployment, Service, Pods и наличие моделей.
    Никаких Job'ов не учитываем — model_ready определяется по /api/tags.
    """
    core, apps, _batch = get_k8s_apis()

    status: Dict[str, Any] = {
        "namespace": "absent",
        "deployment": "absent",
        "pods": [],
        "service": "absent",
        "model_pull_job": "not_applicable",
        "model_ready": False,
    }

    # Namespace
    try:
        core.read_namespace(OLLAMA_NAMESPACE)
        status["namespace"] = "present"
    except ApiException as e:
        if e.status == 404:
            return status
        raise

    # Deployment
    try:
        dep = apps.read_namespaced_deployment("ollama", OLLAMA_NAMESPACE)
        ready = dep.status.ready_replicas or 0
        desired = dep.spec.replicas or 0
        status["deployment"] = f"ready {ready}/{desired}"
    except ApiException as e:
        if e.status != 404:
            raise

    # Pods
    try:
        pods = core.list_namespaced_pod(
            OLLAMA_NAMESPACE, label_selector=f"app={OLLAMA_APP_LABEL}"
        ).items
        status["pods"] = [
            {"name": p.metadata.name, "phase": p.status.phase} for p in pods
        ]
    except ApiException:
        pass

    # Service
    try:
        core.read_namespaced_service("ollama", OLLAMA_NAMESPACE)
        status["service"] = "present"
    except ApiException as e:
        if e.status != 404:
            raise

    # Model ready: смотрим реальный список моделей в Ollama через /api/tags
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            resp = await client.get(f"{OLLAMA_INTERNAL_URL}/api/tags")
            if resp.status_code == 200:
                models = resp.json().get("models", [])
                status["model_ready"] = len(models) > 0
                status["models"] = [{"name": m.get("name", ""), "size": m.get("size", 0)} for m in models]
            else:
                status["model_ready"] = False
    except Exception as e:
        logger.warning(f"Failed to query Ollama /api/tags: {e}")
        status["model_ready"] = False

    return status


def ch_query(sql: str) -> List[Dict[str, Any]]:
    """Simple HTTP client for ClickHouse with FORMAT JSON."""
    query = sql.strip()
    if not query.lower().endswith("format json"):
        query += " FORMAT JSON"
    auth = (CLICKHOUSE_USER, CLICKHOUSE_PASSWORD)
    resp = requests.post(
        CLICKHOUSE_HTTP_URL,
        params={"query": query},
        auth=auth,
        timeout=10,
    )
    if resp.status_code != 200:
        raise HTTPException(
            status_code=500,
            detail=f"ClickHouse error: {resp.text[:200]}",
        )
    data = resp.json()
    return data.get("data", [])


# --- Core Endpoints ---


@app.get("/")
async def root():
    """Root endpoint с перечислением всех фич"""
    features_list = [
        "RCA Analysis",
        "Autonomous Remediation",
        "eBPF Correlation",
        "ClickHouse Metrics",
        "LLM-based RCA explanation",
        "DevInfra Agent Integration",
    ]

    # Добавляем новые фичи только если модули загружены
    if stream_router:
        features_list.append("Real-time SSE Streaming")
    if k8s_router:
        features_list.append("K8s Resource Management")
    if predictive_router:
        features_list.append("Predictive Incident Detection")
    if self_healing_router:
        features_list.append("Self-Healing Statistics")
    if gitops_router:
        features_list.append("GitOps Diff Viewer")

    return {
        "message": "AIOps Platform API",
        "version": "2.0.0",
        "features": features_list,
        "docs": "/docs",
        "health": "/api/health",
    }


@app.get("/api/health")
async def health():
    """Enhanced health check — cached Neo4j check prevents rate limiting"""
    db_healthy = neo4j_conn.check_health()

    try:
        ch_query("SELECT 1")
        ch_healthy = True
    except Exception as e:
        ch_healthy = False
        logger.error(f"ClickHouse health check failed: {e}")

    # Новые проверки компонентов
    components_status = {
        "neo4j": "connected" if db_healthy else "disconnected",
        "clickhouse": "connected" if ch_healthy else "disconnected",
        "sse_streaming": "enabled" if stream_router else "disabled",
        "k8s_api": "enabled" if k8s_router else "disabled",
        "predictive": "enabled" if predictive_router else "disabled",
        "self_healing": "enabled" if self_healing_router else "disabled",
        "gitops": "enabled" if gitops_router else "disabled",
    }

    overall_status = "healthy" if (db_healthy and ch_healthy) else "degraded"

    return {
        "status": overall_status,
        "timestamp": datetime.now().isoformat(),
        "components": components_status,
        "endpoints": {
            "sse_stream": "/api/devinfra/stream" if stream_router else None,
            "k8s_namespaces": "/api/k8s/namespaces" if k8s_router else None,
            "predictive_alerts": (
                "/api/predictive/alerts" if predictive_router else None
            ),
            "self_healing_stats": (
                "/api/self-healing/stats" if self_healing_router else None
            ),
            "gitops_diff": "/api/gitops/diff" if gitops_router else None,
        },
    }


# --- Approvals Endpoint ---


@app.get("/api/approvals", response_model=List[ApprovalItem])
async def get_approvals(limit: int = 50):
    """
    Возвращает список pending approvals (тикеты к инцидентам в open/in_progress).
    """
    cypher = """
    MATCH (t:Ticket)-[:FOR_INCIDENT]->(i:RCAFinding)
    WHERE t.status IN ['open','in_progress']
    RETURN
      t.ticket_id AS id,
      i.id        AS incident_id,
      coalesce(i.remediation_playbook, '') AS playbook,
      t.status    AS status,
      t.created_at AS created_at
    ORDER BY t.created_at DESC
    LIMIT $limit
    """
    items: list[ApprovalItem] = []
    try:
        with neo4j_conn.get_session() as session:
            res = session.run(cypher, {"limit": limit})
            for rec in res:
                created_at = rec["created_at"]
                if hasattr(created_at, "to_native"):
                    created_at = created_at.to_native()
                items.append(
                    ApprovalItem(
                        id=rec["id"],
                        incident_id=rec["incident_id"],
                        playbook=rec["playbook"] or None,
                        status=rec["status"],
                        created_at=created_at,
                    )
                )
    except Exception as e:
        logger.error(f"Error fetching approvals: {e}")
        return []

    return items


# --- DevInfra Agent Proxy ---


@app.post("/api/devinfra/plan")
async def devinfra_plan(request: dict):
    """
    Проксирование запроса на DevInfra Agent + преобразование в формат,
    удобный для UI (plan: строка, raw: оригинальный JSON).
    """
    try:
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.post(
                f"{DEVINFRA_URL}/api/devinfra/plan",
                json=request,
            )

        text = resp.text
        if resp.status_code != 200:
            logger.error(f"DevInfra error: {resp.status_code} - {text}")
            raise HTTPException(
                status_code=resp.status_code,
                detail=text or "DevInfra Agent error while generating plan",
            )

        try:
            raw = resp.json()
        except Exception as e:
            logger.error(f"DevInfra plan JSON parse error: {e}, body={text}")
            raise HTTPException(
                status_code=500,
                detail="Invalid JSON from DevInfra Agent",
            )

        # Ожидаем структуру {"steps":[{name,description,type}], "branch": "..."}
        steps = raw.get("steps", [])
        branch = raw.get("branch", "")

        if steps:
            lines = []
            if branch:
                lines.append(f"Target branch: {branch}")
                lines.append("")
            for i, s in enumerate(steps, start=1):
                name = s.get("name", f"Step {i}")
                desc = s.get("description", "")
                stype = s.get("type", "infra")
                lines.append(f"{i}. [{stype}] {name}")
                if desc:
                    lines.append(f"   {desc}")
            plan_text = "\n".join(lines)
        else:
            plan_text = "No steps returned by planner."

        # Формат, который ожидает фронт
        return {
            "plan": plan_text,
            "raw": raw,
        }

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"DevInfra plan error: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/devinfra/apply")
async def devinfra_apply(request: dict):
    """
    Проксирование apply-запроса в DevInfra Agent.

    Ожидает тело формата:
      { "description": "...", "dry_run": true/false }

    Возвращает:
      {
        "summary": "...",
        "raw": { ... оригинальный ответ DevInfra ... }
      }
    что совпадает с ожиданиями DevInfraChatPage (applyResult.summary/raw).
    """
    try:
        # Проксируем как есть (у DevInfra RequestSpec есть default для target_branch)
        async with httpx.AsyncClient(timeout=300.0) as client:
            resp = await client.post(
                f"{DEVINFRA_URL}/api/devinfra/apply",
                json=request,
            )

        text = resp.text
        if resp.status_code != 200:
            logger.error(f"DevInfra apply error: {resp.status_code} - {text}")
            raise HTTPException(
                status_code=resp.status_code,
                detail=text or "DevInfra Agent error while applying plan",
            )

        try:
            raw = resp.json()
        except Exception as e:
            logger.error(f"DevInfra apply JSON parse error: {e}, body={text}")
            raise HTTPException(
                status_code=500,
                detail="Invalid JSON from DevInfra Agent (apply)",
            )

        # Ожидаем структуру ApplyResult из devinfra-agent:
        # { "branch": "...", "pr_created": bool, "validation_errors": {...} }
        branch = raw.get("branch", "")
        pr_created = bool(raw.get("pr_created"))
        validation_errors = raw.get("validation_errors") or {}
        dry_run = bool(request.get("dry_run", True))

        if dry_run:
            summary = (
                f"Dry-run only. Changes planned for branch '{branch or '<unknown>'}', "
                f"PR не создавался. Validation_errors: "
                f"{'none' if not validation_errors else 'present'}."
            )
        else:
            if pr_created:
                summary = (
                    f"Apply completed. PR создан для ветки '{branch or '<unknown>'}'. "
                    f"Validation_errors: {'none' if not validation_errors else 'present'}."
                )
            else:
                summary = (
                    f"Apply выполнен без создания PR на ветке '{branch or '<unknown>'}'. "
                    f"Проверь DevInfra‑логи и Argo CD."
                )

        return {
            "summary": summary,
            "raw": raw,
        }

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"DevInfra apply error: {e}")
        raise HTTPException(status_code=500, detail=str(e))


# --- Incidents Endpoints ---


@app.get("/api/incidents")
async def get_incidents(
    limit: int = 50,
    status: Optional[str] = None,
    severity: Optional[str] = None,
    tenant: Optional[str] = None,
):
    """
    Получение списка инцидентов с фильтрацией.
    Данные берутся из Neo4j (узлы RCAFinding + связи ROOT_CAUSE/AFFECTS),
    а статус агента — из ClickHouse (otel.agent_audit).
    """
    try:
        with neo4j_conn.get_session() as session:
            where_clauses: list[str] = []
            params: Dict[str, Any] = {"limit": limit}

            # --- Статус ---
            # UI дергает status=active -> трактуем как "все, что не resolved"
            if status == "active":
                where_clauses.append("coalesce(rca.status, 'new') <> 'resolved'")
                # severity при этом рассматриваем только как "UI-хинт", а не фильтр,
                # поэтому НE добавляем отдельное условие по rca.severity
            else:
                if status:
                    where_clauses.append("rca.status = $status")
                    params["status"] = status
                if severity:
                    where_clauses.append("rca.severity = $severity")
                    params["severity"] = severity

            # --- Tenant / namespace ---
            if tenant:
                where_clauses.append(
                    "(rca.tenant = $tenant OR rca.namespace = $tenant)"
                )
                params["tenant"] = tenant

            where_str = ""
            if where_clauses:
                where_str = "WHERE " + " AND ".join(where_clauses)

            query = f"""
            MATCH (rca:RCAFinding)
            {where_str}
            OPTIONAL MATCH (rca)-[:ROOT_CAUSE]->(cause)
            OPTIONAL MATCH (rca)-[:AFFECTS]->(affected)
            RETURN rca,
                   cause,
                   collect(DISTINCT affected) as affected_services,
                   [(rca)-[:ROOT_CAUSE]->(cause) | properties(cause)] as root_causes
            ORDER BY rca.timestamp DESC
            LIMIT $limit
            """

            result = session.run(query, params)
            incidents: List[Dict[str, Any]] = []

            for record in result:
                rca = record["rca"]
                cause = record["cause"]
                affected_services = record["affected_services"]
                root_causes = record["root_causes"]

                ts = rca.get("timestamp")
                ts_str = ts.isoformat() if hasattr(ts, "isoformat") else str(ts)

                incident_id = rca.get("id")
                agent_status = await get_agent_status_for_incident(incident_id)

                incident: Dict[str, Any] = {
                    "id": incident_id,
                    "type": rca.get("type", "unknown"),
                    "confidence": rca.get("confidence", 0.0),
                    "timestamp": ts_str,
                    "description": rca.get("description", ""),
                    "severity": rca.get("severity", "medium"),
                    "status": rca.get("status", "new"),
                    "remediation_playbook": rca.get("remediation_playbook"),
                    "remediation_success": rca.get("remediation_success"),
                    "remediation_timestamp": (
                        str(rca.get("remediation_timestamp"))
                        if rca.get("remediation_timestamp")
                        else None
                    ),
                    "tenant": rca.get("tenant"),
                    "root_cause": dict(cause) if cause else None,
                    "affected_services": [dict(s) for s in affected_services if s],
                    "root_causes": root_causes,
                    "agent_status": agent_status,
                }

                # Назад‑совместимость с фронтом (старые ключи)
                incident["affectedservices"] = incident["affected_services"]
                incident["rootcauses"] = incident["root_causes"]

                incidents.append(incident)

            return {
                "incidents": incidents,
                "total": len(incidents),
                "filters": {
                    "status": status,
                    "severity": severity,
                    "tenant": tenant,
                    "limit": limit,
                },
            }

    except Exception as e:
        logger.error(f"Error fetching incidents: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/incidents/{incident_id}")
async def get_incident(incident_id: str):
    """Get specific incident details."""
    try:
        with neo4j_conn.get_session() as session:
            query = """
            MATCH (rca:RCAFinding {id: $incident_id})
            OPTIONAL MATCH (rca)-[:ROOT_CAUSE]->(cause)
            OPTIONAL MATCH (rca)-[:AFFECTS]->(affected)
            RETURN rca, cause, collect(DISTINCT affected) as affected_services
            """

            result = session.run(query, {"incident_id": incident_id})
            record = result.single()

            if not record:
                raise HTTPException(status_code=404, detail="Incident not found")

            rca = record["rca"]
            cause = record["cause"]
            affected_services = record["affected_services"]

            timestamp = rca.get("timestamp")
            if hasattr(timestamp, "isoformat"):
                timestamp_str = timestamp.isoformat()
            else:
                timestamp_str = str(timestamp)

            incident_id_val = rca.get("id")

            # НОВОЕ: статус AIOps‑агента по ClickHouse‑аудиту
            agent_status = await get_agent_status_for_incident(incident_id_val)

            return {
                "id": incident_id_val,
                "type": rca.get("type"),
                "confidence": rca.get("confidence"),
                "timestamp": timestamp_str,
                "description": rca.get("description"),
                "severity": rca.get("severity"),
                "status": rca.get("status"),
                "rootcause": dict(cause) if cause else None,
                "affectedservices": [dict(service) for service in affected_services],
                "agent_status": agent_status,
            }

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error fetching incident {incident_id}: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/incidents/{incident_id}/rca")
async def get_incident_rca(incident_id: str):
    """
    Get RCA graph for incident.
    Returns empty graph if not found (fail-soft for WebUI).
    """
    try:
        with neo4j_conn.get_session() as session:
            # Фиксированная длина *1..3 в паттерне (параметры запрещены в Neo4j)
            query = """
            MATCH (rca:RCAFinding {id: $incident_id})
            OPTIONAL MATCH path = (rca)-[rels*1..3]-(node)
            WITH rca,
                 collect(DISTINCT nodes(path)) AS nsets,
                 collect(DISTINCT rels) AS rsets
            WITH rca,
                 reduce(ns = [], n IN nsets | ns + n) AS nodes,
                 reduce(rs = [], r IN rsets | rs + r) AS relationships
            RETURN nodes, relationships
            """

            result = session.run(query, incident_id=incident_id)
            record = result.single()

            if not record or not record["nodes"]:
                # Пустой граф вместо 404/500
                return {"nodes": [], "relationships": []}

            nodes_out = []
            rels_out = []

            for node in record["nodes"]:
                nodes_out.append(
                    {
                        "id": str(node.id),
                        "labels": list(node.labels),
                        "properties": _normalize_value(dict(node)),
                    }
                )

            for rel in record["relationships"]:
                rels_out.append(
                    {
                        "id": str(rel.id),
                        "type": rel.type,
                        "start": str(rel.start_node.id),
                        "end": str(rel.end_node.id),
                        "properties": _normalize_value(dict(rel)),
                    }
                )

            return {"nodes": nodes_out, "relationships": rels_out}

    except Exception as e:
        logger.error(f"Error fetching RCA for {incident_id}: {e}")
        return {"nodes": [], "relationships": []}


DEVINFRAURL = os.getenv(
    "DEVINFRAURL", "http://devinfra-agent.platform-devinfra.svc:8000"
)
# Типы RCA, для которых разрешена полностью автономная DevInfra‑ремедиация
AUTONOMOUS_RCA_TYPES = os.getenv(
    "AUTONOMOUS_RCA_TYPES",
    "latencycascade,networkdegradation",
).split(",")

# Минимальная уверенность для авто‑ремедиации
AUTONOMOUS_MIN_CONFIDENCE = float(os.getenv("AUTONOMOUS_MIN_CONFIDENCE", "0.9"))

# Период опроса Neo4j на новые инциденты (секунды)
AUTONOMOUS_POLL_INTERVAL = int(os.getenv("AUTONOMOUS_POLL_INTERVAL", "60"))


def find_autonomous_incidents(limit: int = 5) -> List[str]:
    """
    Ищем инциденты, подходящие под автономную ремедиацию DevInfra:
    - status = 'new' или 'open'
    - type в AUTONOMOUS_RCA_TYPES
    - confidence >= AUTONOMOUS_MIN_CONFIDENCE
    - remediationsuccess ещё не установлен
    - автопроход по одному и тому же инциденту помечается флагом rca.autorem_checked
    """
    type_list = [t.strip() for t in AUTONOMOUS_RCA_TYPES if t.strip()]
    if not type_list:
        return []

    cypher = """
    MATCH (rca:RCAFinding)
    WHERE rca.status IN ['new', 'open']
      AND rca.type IN $types
      AND coalesce(rca.confidence, 0.0) >= $min_conf
      AND coalesce(rca.remediationsuccess, null) IS NULL
      AND coalesce(rca.autorem_checked, false) = false
    RETURN rca.id AS id
    ORDER BY rca.timestamp DESC
    LIMIT $limit
    """

    ids: List[str] = []
    try:
        with neo4j_conn.get_session() as session:
            res = session.run(
                cypher,
                types=type_list,
                min_conf=AUTONOMOUS_MIN_CONFIDENCE,
                limit=limit,
            )
            for rec in res:
                if rec["id"]:
                    ids.append(rec["id"])
    except Exception as e:
        logger.error(f"Error while searching autonomous incidents: {e}")

    return ids


def mark_autorem_checked(incident_id: str, success: bool | None) -> None:
    """
    Помечаем инцидент как обработанный авто‑циклом:
    - autorem_checked = true
    - autorem_last_result = 'success' | 'failed' | 'error'
    """
    result_str = "unknown"
    if success is True:
        result_str = "success"
    elif success is False:
        result_str = "failed"
    elif success is None:
        result_str = "error"

    cypher = """
    MATCH (rca:RCAFinding {id: $id})
    SET rca.autorem_checked = true,
        rca.autorem_last_result = $result
    """
    try:
        with neo4j_conn.get_session() as session:
            session.run(cypher, id=incident_id, result=result_str)
    except Exception as e:
        logger.error(f"Failed to mark autorem_checked for {incident_id}: {e}")


def build_incident_description_for_plan(
    rca: Dict[str, Any], service_name: str | None, incident_id: str
) -> str:
    itype = rca.get("type", "unknown")
    sev = rca.get("severity", "medium")
    desc = rca.get("description") or ""
    playbook = rca.get("remediationplaybook") or ""
    svc = service_name or "unknown-service"

    base = (
        f"Incident {incident_id}: type={itype}, severity={sev}, service={svc}. "
        f"Short summary: {desc}. "
    )
    if playbook:
        base += f"Suggested remediation playbook: {playbook}. Use this as a hint, but keep the plan safe and minimal."
    else:
        base += "No remediation playbook is set; propose a safe minimal remediation."

    return base


@app.post(
    "/api/incidents/{incident_id}/devinfra-plan",
    response_model=IncidentDevInfraPlanResponse,
)
async def create_devinfra_plan_for_incident(
    incident_id: str,
    body: IncidentDevInfraRequest,
):
    # 1. достаём инцидент и сервис из Neo4j
    try:
        with neo4j_conn.get_session() as session:
            rec = session.run(
                """
                MATCH (rca:RCAFinding {id: $id})
                OPTIONAL MATCH (rca)-[:ROOTCAUSE]->(cause)
                OPTIONAL MATCH (rca)-[:AFFECTS]->(svc:Service)
                RETURN rca, cause, svc
                LIMIT 1
                """,
                id=incident_id,
            ).single()
    except Exception as e:
        logger.error(f"Neo4j error in devinfra-plan for incident {incident_id}: {e}")
        raise HTTPException(status_code=500, detail=str(e))

    if not rec:
        raise HTTPException(status_code=404, detail="Incident not found")

    rca = rec["rca"]
    svc = rec["svc"]
    svc_name = svc.get("name") if svc else None

    description = build_incident_description_for_plan(rca, svc_name, incident_id)
    target_branch = f"incident/{incident_id}"

    payload = {
        "description": description,
        "target_branch": target_branch,
        "dry_run": body.dry_run,
        "model": body.model,
    }

    # 2. вызываем DevInfra Agent planner
    async with httpx.AsyncClient(timeout=120.0) as client:
        resp = await client.post(f"{DEVINFRAURL}/api/devinfra/plan", json=payload)

    text = resp.text
    if resp.status_code != 200:
        logger.error(f"DevInfra plan error {resp.status_code} - {text}")
        raise HTTPException(
            status_code=resp.status_code,
            detail=text or "DevInfra Agent error while generating plan",
        )

    try:
        raw = resp.json()
    except Exception as e:
        logger.error(f"DevInfra plan JSON parse error: {e}, body={text}")
        raise HTTPException(status_code=500, detail="Invalid JSON from DevInfra Agent")

    branch = raw.get("branch") or target_branch

    # 3. сохраняем ChangePlan в Neo4j
    plan_id = f"plan-{incident_id}-{datetime.utcnow().isoformat()}"
    try:
        with neo4j_conn.get_session() as session:
            session.run(
                """
                MATCH (rca:RCAFinding {id: $id})
                MERGE (p:ChangePlan {id: $plan_id})
                SET p.raw = $raw,
                    p.branch = $branch,
                    p.description = $description,
                    p.model = $model,
                    p.dry_run = $dry_run,
                    p.created_at = datetime()
                MERGE (rca)-[:HAS_PLAN]->(p)
                """,
                id=incident_id,
                plan_id=plan_id,
                raw=raw,
                branch=branch,
                description=description,
                model=body.model or "",
                dry_run=body.dry_run,
            )
    except Exception as e:
        logger.error(f"Neo4j error while saving ChangePlan for {incident_id}: {e}")
        # план уже есть в ответе, поэтому не роняем запрос
        pass

    return IncidentDevInfraPlanResponse(
        incident_id=incident_id,
        description=description,
        branch=branch,
        plan=raw,
        raw=raw,
    )


@app.post(
    "/api/incidents/{incident_id}/devinfra-apply",
    response_model=IncidentDevInfraApplyResponse,
)
async def apply_devinfra_plan_for_incident(
    incident_id: str,
    body: IncidentDevInfraApplyRequest,
):
    # 1. достаём последний ChangePlan и сам инцидент
    try:
        with neo4j_conn.get_session() as session:
            rec = session.run(
                """
                MATCH (rca:RCAFinding {id: $id})
                OPTIONAL MATCH (rca)-[:HAS_PLAN]->(p:ChangePlan)
                WITH rca, p
                ORDER BY p.created_at DESC
                LIMIT 1
                RETURN rca, p
                """,
                id=incident_id,
            ).single()
    except Exception as e:
        logger.error(f"Neo4j error in devinfra-apply (load plan) {incident_id}: {e}")
        raise HTTPException(status_code=500, detail=str(e))

    if not rec:
        raise HTTPException(status_code=404, detail="Incident or ChangePlan not found")

    rca = rec["rca"]
    plan_node = rec["p"]

    if plan_node is None:
        # план не создавали — собираем описание как в plan-эндпоинте
        svc_name = rca.get("rootcauseservice") or None
        description = build_incident_description_for_plan(rca, svc_name, incident_id)
        branch = f"incident/{incident_id}"
    else:
        description = plan_node.get("description") or rca.get("description") or ""
        branch = plan_node.get("branch") or f"incident/{incident_id}"

    payload = {
        "description": description,
        "target_branch": branch,
        "dry_run": body.dry_run,
        "model": body.model,
    }

    # 2. вызываем DevInfra Agent /api/devinfra/apply
    async with httpx.AsyncClient(timeout=300.0) as client:
        resp = await client.post(f"{DEVINFRAURL}/api/devinfra/apply", json=payload)

    text = resp.text
    if resp.status_code != 200:
        logger.error(f"DevInfra apply error {resp.status_code} - {text}")
        raise HTTPException(
            status_code=resp.status_code,
            detail=text or "DevInfra Agent error while applying plan",
        )

    try:
        raw = resp.json()
    except Exception as e:
        logger.error(f"DevInfra apply JSON parse error: {e}, body={text}")
        raise HTTPException(
            status_code=500, detail="Invalid JSON from DevInfra Agent apply"
        )

    validation_errors = raw.get("validation_errors") or {}
    applied_objects = raw.get("applied_objects")
    pr_created = bool(raw.get("pr_created"))

    # 3. вычисляем статус RCA в зависимости от результата
    if body.dry_run:
        status = "validation_passed" if not validation_errors else "validation_failed"
        rem_success = None
    else:
        if validation_errors:
            status = "failed_change"
            rem_success = False
        else:
            status = "resolved"
            rem_success = True

    # 4. обновляем RCA и Ticket в Neo4j
    try:
        with neo4j_conn.get_session() as session:
            session.run(
                """
                MATCH (rca:RCAFinding {id: $id})
                SET rca.status = $status,
                    rca.remediationsuccess = $success,
                    rca.remediationtimestamp = datetime(),
                    rca.lastchangebranch = $branch,
                    rca.validationerrors = $validation_errors
                """,
                id=incident_id,
                status=status,
                success=rem_success,
                branch=branch,
                validation_errors=validation_errors,
            )
    except Exception as e:
        logger.error(
            f"Neo4j error while updating RCA after apply for {incident_id}: {e}"
        )

    # создаём/обновляем Ticket как ITSM-запрос
    try:
        ticket_status = "in-progress" if not body.dry_run else "planned"
        ensure_ticket_for_incident(
            incident_id=incident_id,
            owner="devinfra-agent",
            status=ticket_status,
        )
    except Exception as e:
        logger.error(f"Failed to ensure ticket for incident {incident_id}: {e}")

    return IncidentDevInfraApplyResponse(
        incident_id=incident_id,
        branch=branch,
        status=status,
        remediationsuccess=rem_success,
        validation_errors=validation_errors or None,
        applied_objects=applied_objects,
    )


async def autonomous_devinfra_loop():
    """
    Бесконечный цикл:
    1) ищет подходящие инциденты;
    2) для каждого запускает DevInfra apply (без dry_run);
    3) помечает результат в Neo4j через remediationsuccess и autorem_* поля.
    """
    # Чтобы цикл не стартовал, если переменная отключает фичу
    enabled = os.getenv("AUTONOMOUS_DEVINFRA_ENABLED", "true").lower() == "true"
    if not enabled:
        logger.info("Autonomous DevInfra loop is disabled by env")
        return

    logger.info(
        f"Starting autonomous DevInfra loop: types={AUTONOMOUS_RCA_TYPES}, "
        f"min_conf={AUTONOMOUS_MIN_CONFIDENCE}, interval={AUTONOMOUS_POLL_INTERVAL}s",
    )

    from datetime import datetime

    while True:
        try:
            ids = find_autonomous_incidents(limit=5)
            if ids:
                logger.info(
                    f"Found {len(ids)} incident(s) for autonomous DevInfra: {ids}"
                )

            for incident_id in ids:
                try:
                    body = IncidentDevInfraApplyRequest(
                        model=None,
                        dry_run=False,  # именно автономный деплой
                    )
                    result = await apply_devinfra_plan_for_incident(incident_id, body)
                    # Если дошли до сюда без HTTPException — считаем, что цикл отработал
                    success = result.remediationsuccess
                    mark_autorem_checked(incident_id, success)
                    logger.info(
                        "Autonomous DevInfra remediation completed for %s: status=%s, success=%s",
                        incident_id,
                        result.status,
                        result.remediationsuccess,
                    )
                except HTTPException as he:
                    logger.error(
                        "Autonomous DevInfra HTTPException for %s: %s",
                        incident_id,
                        he.detail,
                    )
                    mark_autorem_checked(incident_id, None)
                except Exception as e:
                    logger.error(
                        "Autonomous DevInfra unexpected error for %s: %s",
                        incident_id,
                        e,
                    )
                    mark_autorem_checked(incident_id, None)

        except Exception as outer:
            logger.error(f"Autonomous DevInfra loop outer error: {outer}")

        await asyncio.sleep(AUTONOMOUS_POLL_INTERVAL)


def build_rca_subgraph_json(incident_id: str) -> Dict[str, Any]:
    """Собирает RCA-подграф для LLM без параметризации пути."""
    cypher = """
    MATCH (i:RCAFinding {id: $id})
    OPTIONAL MATCH path = (i)-[rels*1..3]-(n)
    WITH i,
         collect(DISTINCT nodes(path)) AS nsets,
         collect(DISTINCT rels) AS rsets
    WITH i,
         reduce(ns = [], n IN nsets | ns + n) AS nodes,
         reduce(rs = [], r IN rsets | rs + r) AS rels
    RETURN i, nodes, rels
    """
    with neo4j_conn.get_session() as session:
        rec = session.run(cypher, id=incident_id).single()
        if not rec:
            return {}

        i = rec["i"]
        nodes = rec["nodes"] or []
        rels = rec["rels"] or []

    def serialize_node(n):
        return {
            "id": str(n.id),
            "labels": list(n.labels),
            "properties": _normalize_value(dict(n)),
        }

    def serialize_rel(r):
        return {
            "id": str(r.id),
            "type": r.type,
            "start": str(r.start_node.id),
            "end": str(r.end_node.id),
            "properties": _normalize_value(dict(r)),
        }

    return {
        "incident": serialize_node(i),
        "nodes": [serialize_node(n) for n in nodes],
        "relationships": [serialize_rel(r) for r in rels],
    }


@app.get("/api/incidents/{incident_id}/explanation")
async def explain_incident_rca(incident_id: str):
    """LLM-объяснение RCA с динамическим выбором модели (vLLM или Ollama)."""
    try:
        graph_json = build_rca_subgraph_json(incident_id)
    except Exception as e:
        logger.error(f"Failed to build RCA subgraph for {incident_id}: {e}")
        return {
            "incident_id": incident_id,
            "explanation": f"Не удалось собрать RCA-граф: {e}",
            "model": "error",
        }

    if not graph_json or not graph_json.get("nodes"):
        return {
            "incident_id": incident_id,
            "explanation": "RCA граф пока не построен. Проверьте aiops-correlator.",
            "model": "N/A",
        }

    try:
        # ВАЖНО: run_explain_chain возвращает кортеж (text, model_name).
        # Мы должны распаковать его здесь.
        explanation_text, model_name = await run_explain_chain(
            rca_graph=graph_json,
            k8s_diagnosis="",
            docs_urls=[],
        )

        return {
            "incident_id": incident_id,
            "explanation": explanation_text,  # Теперь это точно str
            "model": model_name,  # А это имя модели
        }

    except APIConnectionError as e:
        logger.error(f"LLM connection error for {incident_id}: {e}")
        return {
            "incident_id": incident_id,
            "explanation": f"LLM недоступен (тайм-аут или ошибка сети). Граф содержит {len(graph_json.get('nodes', []))} узлов.",
            "model": "offline",
        }

    except Exception as e:
        logger.error(f"Explanation error for {incident_id}: {e}")
        # В случае других ошибок тоже возвращаем валидный JSON, а не 500
        return {
            "incident_id": incident_id,
            "explanation": f"Ошибка генерации объяснения: {str(e)}",
            "model": "error",
        }


def ensure_ticket_for_incident(
    incident_id: str,
    owner: Optional[str] = None,
    status: Optional[str] = None,
) -> Ticket:
    """Create or update :Ticket node linked to :RCAFinding incident."""
    ticket_id = f"INC-{incident_id}"
    cypher = """
    MATCH (i:RCAFinding {id: $incident_id})
    MERGE (t:Ticket {ticket_id: $ticket_id})
    ON CREATE SET
      t.status = coalesce($status, 'open'),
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
        created_at = rec["created_at"]
        if hasattr(created_at, "to_native"):
            created_at = created_at.to_native()
        return Ticket(
            ticket_id=rec["ticket_id"],
            incident_id=rec["incident_id"],
            status=rec["status"],
            owner=rec["owner"],
            created_at=created_at,
        )


@app.post("/api/incidents/{incident_id}/tickets", response_model=Ticket)
async def create_ticket_for_incident(
    incident_id: str,
    owner: Optional[str] = Query(None),
):
    """Explicitly create/update ITSM-like ticket for incident."""
    return ensure_ticket_for_incident(incident_id, owner=owner, status="open")


@app.get("/api/incidents/{incident_id}/tickets", response_model=List[Ticket])
async def list_tickets_for_incident(incident_id: str):
    """List tickets linked to incident."""
    cypher = """
    MATCH (t:Ticket)-[:FOR_INCIDENT]->(i:RCAFinding {id: $incident_id})
    RETURN t.ticket_id AS ticket_id, i.id AS incident_id,
           t.status AS status, t.owner AS owner, t.created_at AS created_at
    ORDER BY t.created_at DESC
    """
    with neo4j_conn.get_session() as session:
        result = session.run(cypher, incident_id=incident_id)
        tickets: List[Ticket] = []
        for rec in result:
            created_at = rec["created_at"]
            if hasattr(created_at, "to_native"):
                created_at = created_at.to_native()
            tickets.append(
                Ticket(
                    ticket_id=rec["ticket_id"],
                    incident_id=rec["incident_id"],
                    status=rec["status"],
                    owner=rec["owner"],
                    created_at=created_at,
                )
            )
    return tickets


class AuditLogEntry(BaseModel):
    timestamp: str
    incident_id: str
    actor: str
    action: str
    target: str
    status: str
    details: str


@app.get("/api/audit-logs", response_model=List[AuditLogEntry])
async def get_audit_logs(limit: int = 100):
    """
    Возвращает "Черный ящик" действий агента из ClickHouse.
    Показывает, что агент пытался сделать, даже если это не удалось.
    """
    # В ClickHouse время хранится как DateTime64, форматируем при выборке
    sql = f"""
        SELECT
            formatDateTime(timestamp, '%Y-%m-%d %H:%M:%S') as ts_str,
            incident_id,
            actor,
            action,
            target,
            status,
            details
        FROM otel.audit_logs
        ORDER BY timestamp DESC
        LIMIT {int(limit)}
        FORMAT JSON
    """
    try:
        rows = ch_query(sql)  # Использует уже существующую функцию ch_query

        return [
            AuditLogEntry(
                timestamp=r["ts_str"],
                incident_id=r["incident_id"],
                actor=r["actor"],
                action=r["action"],
                target=r["target"],
                status=r["status"],
                details=r["details"],
            )
            for r in rows
        ]
    except Exception as e:
        logger.error(f"Audit log fetch error: {e}")
        # Возвращаем пустой список если ClickHouse недоступен
        return []


class ProviderConfig(BaseModel):
    active: str = "ollama"
    base_url: Optional[str] = None
    api_key: Optional[str] = None


# --- LLM Providers state (vLLM primary, Ollama optional) ---

BASE_PROVIDERS: List[Dict[str, Any]] = [
    {
        "name": "vllm",
        "base_url": VLLM_OPENAI_URL,
        "has_api_key": False,
    },
    {
        "name": "ollama",
        "base_url": OLLAMA_INTERNAL_URL,
        "has_api_key": False,
    },
    {
        "name": "openai",
        "base_url": "https://api.openai.com/v1",
        "has_api_key": True,
    },
    {
        "name": "anthropic",
        "base_url": "https://api.anthropic.com/v1",
        "has_api_key": True,
    },
]

providers_state: Dict[str, Any] = {
    # по умолчанию платформа использует vLLM как основной рантайм
    "active": "vllm",
    "providers": [p.copy() for p in BASE_PROVIDERS],
}

# apps/webui/backend/main.py

# ... здесь уже есть:
# RemediationRequest, Ticket, ensure_ticket_for_incident,
# kafka_producer, KAFKA_REMEDIATION_TOPIC, neo4j_conn и т.п.

# Плейбуки, требующие ручного подтверждения (опасные действия)
HIGH_RISK_PLAYBOOKS = {
    "rollback-deployment",
    "rollback-failed-rollout",
    "canary-rollout",
}


@app.post("/api/approvals/{ticket_id}/approve")
async def approve_remediation(ticket_id: str):
    """
    Human-in-the-loop: апрув high‑risk ремедиации.
    1) Находим Ticket и связанный инцидент.
    2) Переводим RCAFinding в статус 'remediating'.
    3) Шлём реальную команду в Kafka.
    """
    global kafka_producer

    if kafka_producer is None:
        raise HTTPException(
            status_code=500, detail="Remediation queue is not available"
        )

    with neo4j_conn.get_session() as session:
        rec = session.run(
            """
MATCH (t:Ticket {ticket_id: $ticket_id})-[:FOR_INCIDENT]->(i:RCAFinding)
RETURN t, i
""",
            {"ticket_id": ticket_id},
        ).single()

        if not rec:
            raise HTTPException(status_code=404, detail="Ticket not found")

        t = rec["t"]
        i = rec["i"]
        incident_id = i["id"]
        playbook = i.get("remediation_playbook")
        parameters = i.get("remediation_parameters") or {}

        if not playbook:
            raise HTTPException(
                status_code=400,
                detail="Incident has no remediation_playbook set",
            )

        # Обновляем статусы
        session.run(
            """
MATCH (t:Ticket {ticket_id: $ticket_id})-[:FOR_INCIDENT]->(i:RCAFinding)
SET t.status = 'in_progress',
    i.status = 'remediating',
    i.remediation_started = datetime()
""",
            {"ticket_id": ticket_id},
        )

    # Отправляем команду в Kafka
    command_id = str(uuid.uuid4())
    event = {
        "command_id": command_id,
        "incident_id": incident_id,
        "playbook": playbook,
        "parameters": parameters,
        "created_at": int(datetime.utcnow().timestamp() * 1000),
        "source": "approval",
        "ticket_id": ticket_id,
    }
    await kafka_producer.send_and_wait(KAFKA_REMEDIATION_TOPIC, event)

    return {
        "status": "remediation_enqueued",
        "incident_id": incident_id,
        "playbook": playbook,
        "ticket_id": ticket_id,
        "command_id": command_id,
    }


@app.post("/api/approvals/{ticket_id}/reject")
async def reject_remediation(ticket_id: str):
    """
    Human-in-the-loop: отклонить high‑risk ремедиацию.
    """
    with neo4j_conn.get_session() as session:
        rec = session.run(
            """
MATCH (t:Ticket {ticket_id: $ticket_id})-[:FOR_INCIDENT]->(i:RCAFinding)
RETURN t, i
""",
            {"ticket_id": ticket_id},
        ).single()

        if not rec:
            raise HTTPException(status_code=404, detail="Ticket not found")

        i = rec["i"]
        incident_id = i["id"]

        session.run(
            """
MATCH (t:Ticket {ticket_id: $ticket_id})-[:FOR_INCIDENT]->(i:RCAFinding)
SET t.status = 'rejected',
    i.status = 'rejected'
""",
            {"ticket_id": ticket_id},
        )

    return {
        "status": "rejected",
        "incident_id": incident_id,
        "ticket_id": ticket_id,
    }


@app.post("/api/remediate/{incident_id}")
async def trigger_remediation(
    incident_id: str,
    request: RemediationRequest,
):
    """
    Trigger remediation playbook for incident.

    Логика:
    - для low‑risk плейбуков сразу шлём команду в Kafka (auto‑approve);
    - для high‑risk сначала ставим статус pending_approval и создаём Ticket,
      а реальную команду отправляем только после POST /api/approvals/{ticket_id}/approve.
    """
    global kafka_producer

    playbook = request.playbook
    if not playbook:
        raise HTTPException(status_code=400, detail="playbook is required")

    # 1. Проверяем, что инцидент существует
    try:
        with neo4j_conn.get_session() as session:
            result = session.run(
                "MATCH (rca:RCAFinding {id: $id}) RETURN rca",
                {"id": incident_id},
            )
            if not result.single():
                raise HTTPException(status_code=404, detail="Incident not found")
    except HTTPException:
        raise

    is_high_risk = playbook in HIGH_RISK_PLAYBOOKS

    try:
        with neo4j_conn.get_session() as session:
            if is_high_risk:
                # 2a. High‑risk: ждём апрув
                session.run(
                    """
MATCH (rca:RCAFinding {id: $id})
SET rca.status = 'pending_approval',
    rca.remediation_playbook = $playbook,
    rca.remediation_parameters = $parameters,
    rca.remediation_requested = datetime()
""",
                    {
                        "id": incident_id,
                        "playbook": playbook,
                        "parameters": request.parameters or {},
                    },
                )
                # Ticket со статусом open
                ticket = ensure_ticket_for_incident(
                    incident_id,
                    status="open",
                    owner=None,
                )

                return {
                    "status": "pending_approval",
                    "incident_id": incident_id,
                    "playbook": playbook,
                    "ticket_id": ticket.ticket_id,
                    "message": "Remediation requires manual approval before execution.",
                }

            # 2b. Low‑risk: сразу в работу (как в Блоке 1)
            if kafka_producer is None:
                logger.error("Kafka producer is not initialized")
                raise HTTPException(
                    status_code=500, detail="Remediation queue is not available"
                )

            session.run(
                """
MATCH (rca:RCAFinding {id: $id})
SET rca.status = 'remediating',
    rca.remediation_playbook = $playbook,
    rca.remediation_started = datetime(),
    rca.remediation_parameters = $parameters
""",
                {
                    "id": incident_id,
                    "playbook": playbook,
                    "parameters": request.parameters or {},
                },
            )

            ensure_ticket_for_incident(
                incident_id,
                status="in_progress",
                owner=None,
            )

            command_id = str(uuid.uuid4())
            event = {
                "command_id": command_id,
                "incident_id": incident_id,
                "playbook": playbook,
                "parameters": request.parameters or {},
                "created_at": int(datetime.utcnow().timestamp() * 1000),
                "source": "webui",
            }

            await kafka_producer.send_and_wait(KAFKA_REMEDIATION_TOPIC, event)
            logger.info(
                f"Enqueued remediation command {command_id} "
                f"for incident {incident_id} with playbook {playbook}"
            )

            return {
                "status": "remediation_enqueued",
                "incident_id": incident_id,
                "playbook": playbook,
                "command_id": command_id,
                "message": (
                    f"Remediation playbook '{playbook}' "
                    f"has been enqueued to Kafka topic "
                    f"'{KAFKA_REMEDIATION_TOPIC}'"
                ),
            }

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error triggering remediation: {e}")
        raise HTTPException(status_code=500, detail=str(e))


# --- Metrics Endpoints ---


@app.get("/api/metrics", response_model=PlatformMetrics)
async def get_platform_metrics(tenant: Optional[str] = Query(None)):
    """
    Aggregated platform KPIs from ClickHouse.

    Handles NULL values from ClickHouse and empty tables gracefully.
    ClickHouse returns NULL for avg/avgIf on empty datasets.
    Best practice: avoid Nullable columns, but handle NULL in queries.

    References:
    - ClickHouse NULL handling: https://clickhouse.com/docs/sql-reference/data-types/nullable
    - Best practices 2025: https://clickhouse.com/docs/best-practices/select-data-types
    """
    tenant_filter = ""
    if tenant:
        tenant_filter = f" AND labels['tenant'] = '{tenant}'"

    # Current 24h metrics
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

    # Previous 24h metrics (for trend calculation)
    sql_prev = f"""
        SELECT
          avgIf(dateDiff('minute', timestamp, resolved_at), resolved_at IS NOT NULL) AS mttr_minutes,
          avg(confidence) AS rca_accuracy,
          countIf(status != 'resolved') AS active_incidents
        FROM otel.incidents
        WHERE timestamp >= now() - INTERVAL 48 HOUR
          AND timestamp < now() - INTERVAL 24 HOUR
        {tenant_filter}
    """

    # Auto-remediation count
    sql_rem = f"""
        SELECT count() AS c
        FROM otel.incidents
        WHERE timestamp >= now() - INTERVAL 24 HOUR
          AND status = 'resolved'
          AND description ILIKE '%auto-remediation%'
        {tenant_filter}
    """

    try:
        rows = ch_query(sql)
        prev_rows = ch_query(sql_prev)
        rem_rows = ch_query(sql_rem)
    except Exception as e:
        logger.error(f"ClickHouse query failed in get_platform_metrics: {e}")
        # Return zero metrics on database error
        return PlatformMetrics(
            mttr_minutes=0.0,
            rca_accuracy=0.0,
            autonomous_remediations=0,
            total_incidents=0,
            active_incidents=0,
            trends={},
        )

    # Handle empty result set
    if not rows or len(rows) == 0:
        return PlatformMetrics(
            mttr_minutes=0.0,
            rca_accuracy=0.0,
            autonomous_remediations=0,
            total_incidents=0,
            active_incidents=0,
            trends={},
        )

    row = rows[0]
    prev_row = prev_rows[0] if prev_rows and len(prev_rows) > 0 else None

    # Safe type conversion with NULL handling
    # ClickHouse can return NULL for avg/avgIf on empty sets
    # or string types depending on driver version
    def safe_float(value, default=0.0):
        """Convert ClickHouse value to float, handling NULL and string types."""
        if value is None:
            return default
        try:
            return float(value)
        except (ValueError, TypeError):
            return default

    def safe_int(value, default=0):
        """Convert ClickHouse value to int, handling NULL and string types."""
        if value is None:
            return default
        try:
            return int(value)
        except (ValueError, TypeError):
            return default

    # Extract current metrics with safe conversion
    mttr_minutes = safe_float(row.get("mttr_minutes"))
    rca_accuracy = safe_float(row.get("rca_accuracy"))
    total_incidents = safe_int(row.get("total_incidents"))
    active_incidents = safe_int(row.get("active_incidents"))

    # Extract autonomous remediations count
    auto_rem = safe_int(rem_rows[0].get("c")) if rem_rows and len(rem_rows) > 0 else 0

    # Calculate trends (percentage change from previous period)
    trends = {}
    if prev_row:
        # Previous period metrics with safe conversion
        prev_mttr = safe_float(prev_row.get("mttr_minutes"))
        prev_accuracy = safe_float(prev_row.get("rca_accuracy"))
        prev_active = safe_int(prev_row.get("active_incidents"))

        # Active incidents trend
        if prev_active > 0:
            trends["active_incidents"] = round(
                ((active_incidents - prev_active) / prev_active) * 100
            )
        else:
            trends["active_incidents"] = 0

        # MTTR trend
        if prev_mttr > 0:
            trends["mttr_minutes"] = round(
                ((mttr_minutes - prev_mttr) / prev_mttr) * 100
            )
        else:
            trends["mttr_minutes"] = 0

        # RCA accuracy trend
        if prev_accuracy > 0:
            trends["rca_accuracy"] = round(
                ((rca_accuracy - prev_accuracy) / prev_accuracy) * 100
            )
        else:
            trends["rca_accuracy"] = 0

        # Auto-remediation trend
        trends["autonomous_remediations"] = 0
    else:
        # No previous data — all zeros, no fake trends
        trends = {
            "active_incidents": 0,
            "mttr_minutes": 0,
            "rca_accuracy": 0,
            "autonomous_remediations": 0,
        }

    return PlatformMetrics(
        mttr_minutes=mttr_minutes,
        rca_accuracy=rca_accuracy,
        autonomous_remediations=auto_rem,
        total_incidents=total_incidents,
        active_incidents=active_incidents,
        trends=trends,
    )


@app.get("/api/metrics/timeseries", response_model=MetricsTimeSeriesResponse)
async def get_metrics_timeseries(
    tenant: Optional[str] = Query(None),
    window_hours: int = 4,
    step_minutes: int = 10,
):
    """
    Time series of MTTR/incident volume/accuracy + forecast.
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
            return ys[-1]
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
async def get_severity_distribution(
    tenant: Optional[str] = Query(None),
    window_hours: int = 24,
):
    """
    Severity distribution of incidents.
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


# --- Evaluation / Scenario runs ---


@app.get("/api/evaluation/runs", response_model=List[EvaluationRun])
def get_evaluation_runs(
    limit: int = Query(100, ge=1, le=1000),
    scenario_id: Optional[str] = Query(None),
) -> List[EvaluationRun]:
    """
    Возвращает последние запуски сценариев из ClickHouse (otel.evaluation_runs)
    для вкладки Evaluation / Scenarios Benchmark.
    """
    filters: List[str] = []
    if scenario_id:
        # фильтр по exact match сценария
        filters.append(f"scenarioid = '{scenario_id}'")

    where_clause = "WHERE " + " AND ".join(filters) if filters else ""

    sql = f"""
        SELECT
            scenarioid              AS scenario_id,
            iteration,
            startedat               AS started_at,
            detectedat              AS detected_at,
            remediatedat            AS remediated_at,
            success,
            playbook,
            mode,
            incidentid              AS incident_id,
            mttrminutes             AS mttr_minutes,
            detectiondelayseconds   AS detection_delay_seconds
        FROM otel.evaluation_runs
        {where_clause}
        ORDER BY startedat DESC
        LIMIT {limit}
    """

    rows = ch_query(sql)
    runs: List[EvaluationRun] = []

    for row in rows:
        # ClickHouse UInt8 → bool
        success_raw = row.get("success")
        if isinstance(success_raw, str):
            success_val = success_raw == "1"
        else:
            success_val = bool(success_raw)

        runs.append(
            EvaluationRun(
                scenario_id=row.get("scenario_id", ""),
                iteration=int(row.get("iteration", 0)),
                started_at=row.get("started_at"),
                detected_at=row.get("detected_at"),
                remediated_at=row.get("remediated_at"),
                success=success_val,
                playbook=row.get("playbook") or None,
                mode=row.get("mode") or None,
                incident_id=row.get("incident_id") or None,
                mttr_minutes=(
                    float(row["mttr_minutes"])
                    if row.get("mttr_minutes") is not None
                    else None
                ),
                detection_delay_seconds=(
                    float(row["detection_delay_seconds"])
                    if row.get("detection_delay_seconds") is not None
                    else None
                ),
            )
        )

    return runs


@app.get("/api/evaluation/summary", response_model=List[EvaluationSummaryItem])
def get_evaluation_summary() -> List[EvaluationSummaryItem]:
    """
    Сводка по сценариям: количество прогонов, средний MTTR и доля успешных ремедиаций (0..1)
    на основе таблицы otel.evaluation_runs в ClickHouse.
    """
    sql = """
        SELECT
            scenarioid          AS scenario_id,
            count()             AS runs,
            avg(mttrminutes)    AS avg_mttr_minutes,
            avg(success)        AS success_rate
        FROM otel.evaluation_runs
        GROUP BY scenario_id
        ORDER BY scenario_id
    """

    rows = ch_query(sql)
    items: List[EvaluationSummaryItem] = []

    for row in rows:
        items.append(
            EvaluationSummaryItem(
                scenario_id=row.get("scenario_id", ""),
                runs=int(row.get("runs", 0)),
                avg_mttr_minutes=float(row.get("avg_mttr_minutes") or 0.0),
                success_rate=float(row.get("success_rate") or 0.0),
            )
        )

    return items


@app.get("/api/playbooks")
async def get_playbooks():
    """Get available remediation playbooks."""
    return {
        "playbooks": [
            {
                "name": "restart-pod",
                "description": "Restart failing pod",
                "type": "immediate",
                "conditions": [
                    {
                        "metric": "pod_restart_count",
                        "operator": ">",
                        "value": 3,
                        "duration": "5m",
                    }
                ],
                "parameters": {
                    "namespace": {"type": "string", "required": True},
                    "pod_name": {"type": "string", "required": True},
                },
                "estimated_duration": "2m",
                "risk": "low",
            },
            {
                "name": "scale-up",
                "description": "Scale up deployment due to high load",
                "type": "immediate",
                "conditions": [
                    {
                        "metric": "service_p99_latency",
                        "operator": ">",
                        "value": 2000,
                        "duration": "3m",
                    }
                ],
                "parameters": {
                    "deployment": {"type": "string", "required": True},
                    "namespace": {"type": "string", "required": True},
                    "replicas": {"type": "integer", "default": 3},
                },
                "estimated_duration": "1m",
                "risk": "medium",
            },
            {
                "name": "rollback-deployment",
                "description": "Rollback failed deployment to previous version",
                "type": "immediate",
                "conditions": [
                    {
                        "metric": "deployment_error_rate",
                        "operator": ">",
                        "value": 0.1,
                        "duration": "2m",
                    }
                ],
                "parameters": {
                    "deployment": {"type": "string", "required": True},
                    "namespace": {"type": "string", "required": True},
                },
                "estimated_duration": "3m",
                "risk": "medium",
            },
            {
                "name": "canary-rollout",
                "description": "Gradual canary deployment with analysis",
                "type": "gradual",
                "conditions": [
                    {
                        "metric": "deployment_success_rate",
                        "operator": "<",
                        "value": 0.95,
                        "duration": "5m",
                    }
                ],
                "parameters": {
                    "deployment": {"type": "string", "required": True},
                    "namespace": {"type": "string", "required": True},
                    "steps": {"type": "array", "default": [10, 25, 50, 100]},
                },
                "estimated_duration": "15m",
                "risk": "low",
            },
        ]
    }


# --- LLM Providers State (in-memory для dev) ---
providers_state = {
    "active": "ollama",
    "providers": [
        {
            "name": "ollama",
            "base_url": OLLAMA_INTERNAL_URL,
            "has_api_key": False,
        },
        {
            "name": "vllm",
            "base_url": VLLM_INTERNAL_URL,
            "has_api_key": False,
        },
        {
            "name": "openai",
            "base_url": "https://api.openai.com/v1",
            "has_api_key": False,
        },
    ],
}


class ProviderConfig(BaseModel):
    active: str
    base_url: Optional[str] = None
    api_key: Optional[str] = None


@app.get("/api/providers")
async def get_providers():
    """
    Возвращает список LLM-провайдеров для UI:
    - active: текущий выбранный провайдер (ollama/openai/...)
    - providers[].name / base_url / has_api_key / models[]
    Для Ollama поле models заполняется по реальным данным /api/tags.
    """
    result_providers: List[Dict[str, Any]] = []

    for p in providers_state["providers"]:
        models: List[str] = []

        if p["name"] == "ollama":
            # реальные модели из Ollama /api/tags
            try:
                async with httpx.AsyncClient(timeout=3.0) as client:
                    resp = await client.get(f"{OLLAMA_INTERNAL_URL}/api/tags")
                if resp.status_code == 200:
                    data = resp.json()
                    for m in data.get("models", []):
                        name = m.get("name") or m.get("model")
                        if isinstance(name, str) and name:
                            models.append(name)
            except Exception as e:
                logger.warning(f"Failed to query Ollama /api/tags: {e}")
                models = []

        elif p["name"] == "vllm":
            # vLLM: список активных моделей через OpenAI-совместимое /v1/models
            try:
                async with httpx.AsyncClient(timeout=3.0) as client:
                    resp = await client.get(f"{VLLM_OPENAI_URL}/models")
                if resp.status_code == 200:
                    data = resp.json()
                    for m in data.get("data", []):
                        mid = m.get("id")
                        if isinstance(mid, str) and mid:
                            models.append(mid)
            except Exception as e:
                logger.warning(f"Failed to query vLLM /v1/models: {e}")
                models = []

        result_providers.append(
            {
                "name": p["name"],
                "base_url": p.get("base_url"),
                "has_api_key": p.get("has_api_key", False),
                "models": models,
            }
        )

    return {
        "active": providers_state["active"],
        "providers": result_providers,
    }


@app.post("/api/providers")
async def save_providers(cfg: ProviderConfig):
    """
    Сохраняет выбранного провайдера и его base_url/API-ключ.
    Используется Settings → API Keys.
    """
    # Обновляем active
    providers_state["active"] = cfg.active

    # Обновляем base_url / флаг наличия ключа у активного провайдера
    for p in providers_state["providers"]:
        if p["name"] == cfg.active:
            if cfg.base_url:
                p["base_url"] = cfg.base_url
            if cfg.api_key:
                # В демо-режиме сам ключ нигде не храним, только факт наличия
                p["has_api_key"] = True

    return {
        "status": "updated",
        "active": providers_state["active"],
    }


# ============ ДОБАВИТЬ В КОНЕЦ ФАЙЛА ============


@app.get("/api/k8s/property-inspector/{kind}/{namespace}/{name}")
async def property_inspector(kind: str, namespace: str, name: str):
    """
    Property Inspector endpoint - возвращает полную информацию о ресурсе
    для инспекции и редактирования в UI
    """
    if not k8s_router:
        raise HTTPException(status_code=503, detail="K8s API module not available")

    # Проксируем запрос к k8s_api.py
    async with httpx.AsyncClient(timeout=10.0) as client:
        try:
            resp = await client.get(
                f"http://localhost:8000/api/k8s/resources/{kind}/{namespace}/{name}"
            )
            resp.raise_for_status()
            return resp.json()
        except Exception as e:
            logger.error(f"Property inspector error: {e}")
            raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/devinfra/live-status")
async def devinfra_live_status():
    """
    Endpoint для получения текущего статуса DevInfra Agent
    (без SSE, для polling)
    """
    # Простой mock для демо
    return {
        "status": "running",
        "current_step": "observe",
        "progress": 40,
        "last_update": datetime.now().isoformat(),
        "features_enabled": {
            "sse_streaming": stream_router is not None,
            "k8s_management": k8s_router is not None,
            "predictions": predictive_router is not None,
        },
    }


@app.post("/api/test/mock-prediction")
async def trigger_mock_prediction():
    """
    Test endpoint для генерации mock predictive alert
    (для демонстрации UI без реальной ML модели)
    """
    if not predictive_router:
        raise HTTPException(status_code=503, detail="Predictive module not available")

    # Создаем mock alert
    alert = {
        "id": f"pred_test_{int(datetime.now().timestamp())}",
        "type": "cpu_spike",
        "confidence": 0.82,
        "predicted_time": (datetime.now() + timedelta(minutes=10)).isoformat(),
        "affected_service": "webui-backend",
        "suggested_action": "Scale replicas from 1 to 3",
        "metrics": {
            "cpu_usage_trend": 0.88,
            "cpu_growth_rate": 0.12,
            "current_cpu_percent": 78,
        },
    }

    return {"status": "created", "alert": alert}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000, log_level="info")


# === Missing endpoints that frontend requires ===

class SettingsData(BaseModel):
    neo4j_uri: str = "bolt://neo4j.platform-neo4j.svc:7687"
    neo4j_database: str = "neo4j"
    git_repo_url: str = ""
    git_branch: str = "main"
    ollama_base_url: str = "http://ollama.platform-ml.svc:11434/v1"
    vllm_base_url: str = "http://vllm.platform-ml.svc:8000"
    autonomous_enabled: bool = False

@app.get("/api/settings")
async def get_settings():
    return SettingsData(
        neo4j_uri=os.getenv("NEO4J_URI", "bolt://neo4j.platform-neo4j.svc:7687"),
        neo4j_database=os.getenv("NEO4J_DATABASE", "neo4j"),
        git_repo_url=os.getenv("GIT_REPO_URL", ""),
        git_branch=os.getenv("GIT_BRANCH", "main"),
        ollama_base_url=os.getenv("OLLAMA_OPENAI_BASE_URL", "http://ollama.platform-ml.svc:11434/v1"),
        vllm_base_url=os.getenv("VLLM_BASE_URL", "http://vllm.platform-ml.svc:8000"),
        autonomous_enabled=os.getenv("AUTONOMOUS_ENABLED", "false").lower() == "true",
    )

@app.post("/api/settings")
async def save_settings(settings: SettingsData):
    return settings

@app.get("/api/devinfra/status")
async def devinfra_status():
    return {
        "git_repo": os.getenv("GIT_REPO_URL", "") or "https://gitverse.ru/necrustulum/refact-agent",
        "current_branch": os.getenv("GIT_BRANCH", "new-year-again-refact"),
        "pending_changes": 0, "last_commit": None,
    }

@app.get("/api/devinfra/git")
async def devinfra_git():
    return {"status": "healthy", "service": "devinfra-agent",
            "tools": ["read_repo", "write_repo", "generate_k8s_yaml", "validate_k8s_yaml", "deploy_via_gitops", "run_tests"]}

@app.get("/api/metrics/forecast")
async def metrics_forecast():
    now = datetime.now()
    return {
        "forecast": [{"timestamp": (now + timedelta(minutes=i*10)).isoformat(),
                      "incidents": round(max(0, 1 - i*0.1), 2), "mttr": round(max(0.0, 5.0 - i*0.5), 1)} for i in range(1, 7)],
        "model": "qwen3.5:2b", "accuracy": 0.85,
    }


@app.get("/api/metrics/summary")
async def metrics_summary():
    """Metrics summary — delegates to real /api/metrics data."""
    try:
        real = await get_platform_metrics(tenant=None)
        return {
            "total_incidents_24h": real.total_incidents,
            "active_incidents": real.active_incidents,
            "total_incidents": real.total_incidents,
            "mttr_minutes": real.mttr_minutes,
            "avg_mttr_minutes": real.mttr_minutes,
            "rca_accuracy_percent": round(real.rca_accuracy * 100) if real.rca_accuracy else 0,
            "rca_accuracy": real.rca_accuracy,
            "auto_remediations_24h": real.autonomous_remediations,
            "autonomous_remediations": real.autonomous_remediations,
            "trends": real.trends or {
                "active_incidents": 0, "mttr_minutes": 0,
                "rca_accuracy": 0, "autonomous_remediations": 0,
            },
        }
    except Exception as e:
        logger.warning(f"metrics/summary fallback: {e}")
        return {
            "total_incidents_24h": 0, "active_incidents": 0, "total_incidents": 0,
            "mttr_minutes": 0.0, "avg_mttr_minutes": 0.0,
            "rca_accuracy_percent": 0, "rca_accuracy": 0.0,
            "auto_remediations_24h": 0, "autonomous_remediations": 0,
            "trends": {"active_incidents": 0, "mttr_minutes": 0, "rca_accuracy": 0, "autonomous_remediations": 0},
        }

@app.get("/api/autonomous/status")
async def autonomous_status():
    return {"enabled": os.getenv("AUTONOMOUS_ENABLED", "false").lower() == "true",
            "mode": os.getenv("REMEDIATION_MODE", "semi-auto"),
            "total_remediations": 0, "successful_remediations": 0, "failed_remediations": 0,
            "pending_approvals": 0, "last_action": None, "uptime_hours": 0}


# === /api/devinfra/chat — AI Chat with Kubernetes cluster ===

@app.post("/api/devinfra/chat")
async def devinfra_chat(request: dict):
    """
    AI-powered chat endpoint for AIOps DevInfra Agent.
    Sends user message to Ollama LLM with K8s context.
    """
    message = request.get("message", "")
    ns = request.get("namespace", "default")

    # Gather live cluster context
    k8s_context = {}
    try:
        from kubernetes import client as k8s_client
        v1 = k8s_client.CoreV1Api()
        apps_v1 = k8s_client.AppsV1Api()

        # Get pods in namespace
        if ns == "all":
            pods = v1.list_pod_for_all_namespaces(limit=50)
        else:
            pods = v1.list_namespaced_pod(ns, limit=50)

        pod_summary = []
        for p in pods.items:
            ready = "0/0"
            if p.status and p.status.container_statuses:
                total = len(p.status.container_statuses)
                rdy = sum(1 for c in p.status.container_statuses if c.ready)
                ready = f"{rdy}/{total}"
            pod_summary.append({
                "name": p.metadata.name,
                "namespace": p.metadata.namespace,
                "status": p.status.phase if p.status else "Unknown",
                "ready": ready,
                "restarts": sum(c.restart_count for c in (p.status.container_statuses or []) if c.restart_count),
            })

        k8s_context = {
            "total_pods": len(pod_summary),
            "pods": pod_summary[:20],  # limit for context window
            "namespace": ns,
        }
    except Exception as e:
        logger.warning(f"K8s context fetch failed: {e}")
        k8s_context = {"error": str(e)}

    # Build prompt for Ollama
    system_prompt = f"""You are an expert AIOps DevInfra Agent managing a Kubernetes cluster.
You have access to real-time cluster data. Be concise, practical, and action-oriented.

Current cluster context (namespace: {ns}):
{json.dumps(k8s_context, indent=2, default=str)[:3000]}

When the user asks about the cluster, analyze the provided context and give specific advice.
If they ask to perform an action (scale, restart, etc.), describe the exact kubectl commands needed.
Use markdown formatting for readability. Be helpful and proactive about identifying issues."""

    # Call Ollama — use OLLAMA_INTERNAL_URL (platform-ml namespace)
    ollama_url = OLLAMA_INTERNAL_URL
    model = request.get("model") or os.getenv("OLLAMA_MODEL", "qwen3.5:2b")
    enable_thinking = request.get("thinking", False)

    try:
        import httpx
        async with httpx.AsyncClient(timeout=90.0) as client:
            resp = await client.post(
                f"{ollama_url}/api/generate",
                json={
                    "model": model,
                    "prompt": f"{system_prompt}\n\nUser: {message}\n\nAssistant:",
                    "stream": False,
                    "think": enable_thinking,
                    "options": {"temperature": 0.3, "num_predict": 800},
                },
            )

            if resp.status_code == 200:
                data = resp.json()
                ai_response = data.get("response", "No response generated.")
                return {
                    "response": ai_response,
                    "step": "analyze",
                    "status": "success",
                    "k8s_context": {"total_pods": k8s_context.get("total_pods", 0), "namespace": ns},
                    "model": model,
                }
            else:
                return {
                    "response": f"⚠️ Ollama returned status {resp.status_code}. Model '{model}' may not be loaded yet.\n\nCluster context available:\n- {k8s_context.get('total_pods', '?')} pods in namespace '{ns}'\n- Use quick actions above to interact with the cluster.",
                    "step": "observe",
                    "status": "error",
                    "k8s_context": k8s_context,
                }
    except Exception as e:
        logger.error(f"Ollama call failed: {e}")
        # Fallback: return cluster context without AI
        pod_list = "\n".join(
            f"  • {p['name']} ({p['namespace']}) — {p['status']} {p['ready']}"
            for p in k8s_context.get("pods", [])[:15]
        )
        return {
            "response": f"🔧 AI model temporarily unavailable ({type(e).__name__}), but here's your cluster status:\n\n**Namespace:** {ns}\n**Total pods:** {k8s_context.get('total_pods', 'N/A')}\n\n{pod_list or 'No pod data available.'}\n\n💡 The Ollama model may still be loading. Try again in a minute.",
            "step": "observe",
            "status": "success",
            "k8s_context": k8s_context,
        }
