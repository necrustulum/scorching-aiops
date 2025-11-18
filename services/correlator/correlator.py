import asyncio
import json
import logging
import os
from datetime import datetime
from typing import Any, Dict, List, Optional

import uvicorn
import yaml
from fastapi import FastAPI, HTTPException
from neo4j import GraphDatabase, Session
from opentelemetry import trace
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("aiops-correlator")

trace.set_tracer_provider(TracerProvider())
tracer = trace.get_tracer(__name__)
otlp_exporter = OTLPSpanExporter(
    endpoint=os.getenv(
        "OTEL_EXPORTER_OTLP_ENDPOINT",
        "http://otel-collector-metrics.platform-observability.svc:4318/v1/traces",
    ),
)
trace.get_tracer_provider().add_span_processor(BatchSpanProcessor(otlp_exporter))

app = FastAPI(title="AIOps Correlator", version="1.2.0")


class CorrelationService:
    """
    Коррелятор:
      - пишет eBPF‑ивенты и OTel‑спаны в Neo4j;
      - коррелирует события в окне времени и строит связи CORRELATES_WITH;
      - запускает эвристический RCA по правилам из heuristics.yaml.
    """

    def __init__(self, neo4j_uri: str, neo4j_user: str, neo4j_password: str):
        self.driver = GraphDatabase.driver(neo4j_uri, auth=(neo4j_user, neo4j_password))
        logger.info("Connected to Neo4j at %s", neo4j_uri)

        heuristics_path = os.getenv("RCA_HEURISTICS_PATH", "/app/heuristics.yaml")
        self.heuristics = self._load_heuristics(heuristics_path)

    def close(self):
        self.driver.close()

    def _session(self) -> Session:
        return self.driver.session()

    # ---------------- Heuristics ----------------

    @staticmethod
    def _load_heuristics(path: str) -> Dict[str, Dict[str, Any]]:
        """
        Загружает rules из heuristics.yaml и индексирует по name.
        Формат берётся из твоего ConfigMap rca-heuristics. [attached_file:65]
        """
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = yaml.safe_load(f) or {}
        except FileNotFoundError:
            logger.warning("Heuristics file %s not found, using defaults", path)
            return {}
        except Exception as e:
            logger.error("Failed to load heuristics from %s: %s", path, e)
            return {}

        rules = data.get("rules", []) or []
        indexed: Dict[str, Dict[str, Any]] = {}
        for rule in rules:
            name = rule.get("name")
            if name:
                indexed[name] = rule
        logger.info("Loaded %d RCA heuristic rules from %s", len(indexed), path)
        return indexed

    def _threshold(
        self,
        rule_name: str,
        metric: str,
        default: float,
    ) -> float:
        """
        Возвращает threshold для комбинации (rule_name, metric) из heuristics.yaml,
        либо default, если правило/метрика не найдены.
        """
        rule = self.heuristics.get(rule_name)
        if not rule:
            return default

        for cond in rule.get("conditions", []):
            if cond.get("metric") == metric:
                try:
                    return float(cond.get("threshold"))
                except (TypeError, ValueError):
                    return default
        return default

    # ---------------- Ingest eBPF ----------------

    def ingest_ebpf_event(self, event: Dict[str, Any]) -> None:
        ts = datetime.utcnow().isoformat()
        event_type = event.get("event_type", "unknown")
        pod_name = (
            event.get("k8s", {})
            .get("pod", {})
            .get("name", "unknown")
        )
        process_exec = event.get("process", {}).get("executable", "")

        event_id = event.get("id") or f"ebpf-{ts}-{pod_name}"
        event["id"] = event_id
        event["timestamp"] = ts

        with self._session() as session:
            session.execute_write(
                self._tx_ingest_ebpf,
                event_id,
                ts,
                event_type,
                pod_name,
                process_exec,
                event,
            )

    @staticmethod
    def _tx_ingest_ebpf(
        tx,
        event_id: str,
        timestamp: str,
        event_type: str,
        pod_name: str,
        process_exec: str,
        payload: Dict[str, Any],
    ):
        tx.run(
            """
            MERGE (p:Pod {name: $pod_name})
            MERGE (e:EBPFEvent {id: $event_id})
            SET e.timestamp = datetime($timestamp),
                e.event_type = $event_type,
                e.pod_name = $pod_name,
                e.process_executable = $process_exec,
                e.raw = $payload
            MERGE (p)-[:GENERATED]->(e)
            """,
            event_id=event_id,
            timestamp=timestamp,
            event_type=event_type,
            pod_name=pod_name,
            process_exec=process_exec,
            payload=payload,
        )

    # ---------------- Ingest OTel span ----------------

    def ingest_otel_span(self, span: Dict[str, Any]) -> None:
        ts = datetime.utcnow().isoformat()
        attributes = span.get("attributes", {}) or {}

        span_id = (
            span.get("span_id")
            or span.get("spanId")
            or attributes.get("span.id")
            or f"span-{ts}"
        )
        trace_id = (
            span.get("trace_id")
            or span.get("traceId")
            or attributes.get("trace.id")
            or "unknown"
        )
        service_name = (
            attributes.get("service.name")
            or span.get("service_name")
            or "unknown-service"
        )
        pod_name = attributes.get("k8s.pod.name", "")
        process_exec = attributes.get("process.executable", "")

        span["span_id"] = span_id
        span["trace_id"] = trace_id
        span["timestamp"] = ts

        with self._session() as session:
            session.execute_write(
                self._tx_ingest_span,
                span_id,
                trace_id,
                ts,
                service_name,
                pod_name,
                process_exec,
                span,
            )

    @staticmethod
    def _tx_ingest_span(
        tx,
        span_id: str,
        trace_id: str,
        timestamp: str,
        service_name: str,
        pod_name: str,
        process_exec: str,
        payload: Dict[str, Any],
    ):
        tx.run(
            """
            MERGE (s:Service {name: $service_name})
            MERGE (span:OTelSpan {span_id: $span_id, trace_id: $trace_id})
            SET span.timestamp = datetime($timestamp),
                span.service_name = $service_name,
                span.pod_name = $pod_name,
                span.process_executable = $process_exec,
                span.raw = $payload
            WITH s, span
            CALL {
              WITH span
              WHERE $pod_name <> ''
              MERGE (p:Pod {name: $pod_name})
              MERGE (s)-[:HAS_POD]->(p)
              MERGE (p)-[:HAS_SPAN]->(span)
            }
            """,
            span_id=span_id,
            trace_id=trace_id,
            timestamp=timestamp,
            service_name=service_name,
            pod_name=pod_name,
            process_exec=process_exec,
            payload=payload,
        )

    # ---------------- Correlation ----------------

    def correlate_recent(self) -> int:
        with self._session() as session:
            result = session.run(
                """
                MATCH (e:EBPFEvent)
                WHERE e.timestamp >= datetime() - duration({minutes: 5})
                MATCH (s:OTelSpan)
                WHERE s.timestamp >= datetime() - duration({minutes: 5})
                  AND abs(duration.between(e.timestamp, s.timestamp).seconds) <= 2
                  AND (
                    (e.pod_name IS NOT NULL AND e.pod_name <> '' AND e.pod_name = s.pod_name)
                    OR
                    (e.process_executable IS NOT NULL AND s.process_executable IS NOT NULL
                     AND s.process_executable CONTAINS e.process_executable)
                  )
                  AND NOT (e)-[:CORRELATES_WITH]->(s)
                WITH e, s,
                     0.4
                     + CASE WHEN e.pod_name = s.pod_name THEN 0.4 ELSE 0 END
                     + CASE
                         WHEN e.process_executable IS NOT NULL
                              AND s.process_executable IS NOT NULL
                              AND s.process_executable CONTAINS e.process_executable
                         THEN 0.2
                         ELSE 0
                       END AS confidence
                WHERE confidence >= 0.6
                MERGE (e)-[r:CORRELATES_WITH]->(s)
                SET r.confidence = confidence,
                    r.timestamp = datetime()
                RETURN count(r) AS created
                """
            )
            created = result.single()["created"]
            return created or 0

    # ---------------- RCA heuristics ----------------

    def run_rca_heuristics(self) -> None:
        """
        Эвристический RCA, где numeric‑пороги берутся из heuristics.yaml
        (если файл недоступен — используются безопасные дефолты). [attached_file:65][web:66][web:78]
        """
        with self._session() as session:
            # latency_cascade
            db_thr = self._threshold("latency_cascade", "db_p99_latency", 1000.0)
            api_thr = self._threshold("latency_cascade", "api_p99_latency", 2000.0)
            fe_thr = self._threshold(
                "latency_cascade",
                "frontend_error_rate",
                0.05,
            )

            session.run(
                """
                MATCH (db:Service {name: $db_service})
                MATCH (api:Service)-[:DEPENDS_ON]->(db)
                MATCH (frontend:Service)-[:DEPENDS_ON]->(api)
                WHERE db.p99_latency > $db_threshold
                  AND api.p99_latency > $api_threshold
                  AND frontend.error_rate > $frontend_threshold
                  AND NOT EXISTS {
                    MATCH (rca:RCAFinding {type:'latency_cascade'})-[:ROOT_CAUSE]->(db)
                    WHERE rca.timestamp >= datetime() - duration({minutes: 5})
                  }
                CREATE (rca:RCAFinding {
                    id: randomUUID(),
                    type: 'latency_cascade',
                    confidence: 0.85,
                    timestamp: datetime(),
                    description: 'Database latency causing API timeouts and frontend errors',
                    severity: 'high',
                    status: 'new'
                })
                MERGE (rca)-[:ROOT_CAUSE]->(db)
                MERGE (rca)-[:AFFECTS]->(api)
                MERGE (rca)-[:AFFECTS]->(frontend)
                """,
                db_service="postgresql",
                db_threshold=db_thr,
                api_threshold=api_thr,
                frontend_threshold=fe_thr,
            )

            # network_degradation
            tcp_thr = self._threshold(
                "network_degradation",
                "tcp_retransmit_rate",
                0.1,
            )
            timeout_thr = self._threshold(
                "network_degradation",
                "service_timeout_rate",
                0.2,
            )

            session.run(
                """
                MATCH (s:Service)
                WHERE s.tcp_retransmit_rate > $tcp_thr
                  AND s.timeout_rate > $timeout_thr
                  AND NOT EXISTS {
                    MATCH (rca:RCAFinding {type:'network_degradation'})-[:ROOT_CAUSE]->(s)
                    WHERE rca.timestamp >= datetime() - duration({minutes: 5})
                  }
                CREATE (rca:RCAFinding {
                    id: randomUUID(),
                    type: 'network_degradation',
                    confidence: 0.75,
                    timestamp: datetime(),
                    description: 'Network issues causing service disruptions',
                    severity: 'medium',
                    status: 'new'
                })
                MERGE (rca)-[:ROOT_CAUSE]->(s)
                """,
                tcp_thr=tcp_thr,
                timeout_thr=timeout_thr,
            )

    # ---------------- API helpers ----------------

    def fetch_recent_correlations(self, limit: int = 50) -> List[Dict[str, Any]]:
        with self._session() as session:
            result = session.run(
                """
                MATCH (e:EBPFEvent)-[r:CORRELATES_WITH]->(s:OTelSpan)
                RETURN e, r, s
                ORDER BY r.timestamp DESC
                LIMIT $limit
                """,
                limit=limit,
            )
            out: List[Dict[str, Any]] = []
            for rec in result:
                e = rec["e"]
                r = rec["r"]
                s = rec["s"]
                out.append(
                    {
                        "ebpf_event": {
                            "id": e["id"],
                            "event_type": e.get("event_type"),
                            "pod_name": e.get("pod_name"),
                            "timestamp": e.get("timestamp"),
                        },
                        "otel_span": {
                            "span_id": s.get("span_id"),
                            "trace_id": s.get("trace_id"),
                            "service_name": s.get("service_name"),
                            "pod_name": s.get("pod_name"),
                            "timestamp": s.get("timestamp"),
                        },
                        "confidence": r.get("confidence"),
                        "timestamp": r.get("timestamp"),
                    }
                )
            return out


correlator = CorrelationService(
    neo4j_uri=os.getenv("NEO4J_URI", "bolt://neo4j.platform-neo4j.svc:7687"),
    neo4j_user=os.getenv("NEO4J_USER", "neo4j"),
    neo4j_password=os.getenv("NEO4J_PASSWORD", "password"),
)


async def background_loop():
    while True:
        try:
            with tracer.start_as_current_span("correlate_and_detect"):
                created = correlator.correlate_recent()
                if created:
                    logger.info("Created %d CORRELATES_WITH edges", created)
                correlator.run_rca_heuristics()
        except Exception as e:
            logger.error("Background correlation error: %s", e)
        await asyncio.sleep(10)


@app.on_event("startup")
async def on_startup():
    asyncio.create_task(background_loop())


@app.on_event("shutdown")
async def on_shutdown():
    correlator.close()


@app.post("/v1/ebpf-event")
async def receive_ebpf_event(event: Dict[str, Any]):
    try:
        correlator.ingest_ebpf_event(event)
        return {"status": "received"}
    except Exception as e:
        logger.error("Error processing eBPF event: %s", e)
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/v1/otel-span")
async def receive_otel_span(span: Dict[str, Any]):
    try:
        correlator.ingest_otel_span(span)
        return {"status": "received"}
    except Exception as e:
        logger.error("Error processing OTel span: %s", e)
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/v1/correlations")
async def get_correlations(limit: int = 50):
    try:
        return correlator.fetch_recent_correlations(limit=limit)
    except Exception as e:
        logger.error("Error fetching correlations: %s", e)
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/health")
async def health():
    return {"status": "healthy", "timestamp": datetime.utcnow().isoformat()}


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000)
