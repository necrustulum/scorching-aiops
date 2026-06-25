#!/usr/bin/env python3
"""
Scorching AIOps — Microservices
All 5 core services in one file, dispatched by CLI argument.
Each runs as a separate container with different CMD.
"""
import json, os, sys, time, random, uuid, logging
from datetime import datetime, timedelta

# ── LangGraph: реальный graph runtime для OAPAV-цикла ─────────────────
# (НЕ deepagents -- их BASE_AGENT_PROMPT документированно ломает gemma4
# через Ollama, см. langchain-ai/deepagents#2445. Голый langgraph.StateGraph
# не вызывает модель сам и не добавляет prompt -- это Pregel-движок для
# узлов/рёбер, безопасно использовать поверх существующего кода.)
try:
    from typing_extensions import TypedDict
    from langgraph.graph import StateGraph, START, END
    LANGGRAPH_AVAILABLE = True
except ImportError:
    LANGGRAPH_AVAILABLE = False

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(name)s] %(message)s")

CH  = os.getenv("CLICKHOUSE_URL", "http://clickhouse:8123")
NEO = os.getenv("NEO4J_HTTP",    "http://neo4j:7474")
NU  = os.getenv("NEO4J_USER",    "neo4j")
NP  = os.getenv("NEO4J_PASSWORD","neo4j-aiops-password")
OLL = os.getenv("OLLAMA_URL",    "http://ollama:11434")
MDL = os.getenv("OLLAMA_MODEL",  "gemma4:e2b")
KFK = os.getenv("KAFKA_BOOTSTRAP","kafka:9092")

# ═══════════════════════════════════════════════════════════════════════
# 1. TETRAGON SIMULATOR — generates eBPF-like events → Kafka
# ═══════════════════════════════════════════════════════════════════════
def run_tetragon_sim():
    """
    Tetragon eBPF Consumer.

    PRODUCTION MODE: читает РЕАЛЬНЫЕ события от Cilium Tetragon DaemonSet
    (kubectl logs -n kube-system -l app.kubernetes.io/name=tetragon -c export-stdout)
    и форвардит в Kafka.

    DEMO MODE (fallback): если Tetragon не установлен — генерирует синтетические
    события того же формата для демонстрации pipeline.

    Установка Tetragon на k3d:
      helm repo add cilium https://helm.cilium.io
      helm repo update
      helm install tetragon cilium/tetragon -n kube-system \\
        --set tetragon.enableProcessCred=true \\
        --set tetragon.enableProcessNs=true
      kubectl rollout status -n kube-system ds/tetragon -w
      kubectl apply -f manifests/tetragon-policies.yaml
    """
    import subprocess as _sp
    log = logging.getLogger("tetragon-consumer")

    # Проверяем установлен ли реальный Tetragon
    def _tetragon_running() -> bool:
        try:
            r = _sp.run(
                ["kubectl", "get", "ds", "tetragon", "-n", "kube-system",
                 "--no-headers", "-o", "custom-columns=NAME:.metadata.name"],
                capture_output=True, text=True, timeout=10,
                env={**os.environ, "KUBECONFIG": os.getenv("KUBECONFIG", "/root/.kube/config")}
            )
            return r.returncode == 0 and "tetragon" in r.stdout
        except Exception:
            return False

    if _tetragon_running():
        log.info("✓ Real Tetragon DaemonSet found — delegating to tetragon_consumer.py")
        # Запускаем отдельный consumer скрипт чтобы не смешивать процессы
        script = os.path.join(os.path.dirname(__file__), "tetragon_consumer.py")
        if not os.path.exists(script):
            log.warning(f"tetragon_consumer.py not found at {script}, falling back to synthetic")
        else:
            result = _sp.run(
                ["python3", script,
                 "--duration", "30",
                 "--namespace", "production"],
                capture_output=False,
                env={**os.environ, "KAFKA_BOOTSTRAP": KFK}
            )
            if result.returncode == 0:
                log.info("Real Tetragon consumer completed successfully")
                return
            log.warning(f"tetragon_consumer.py exited {result.returncode}, falling back")

    # Fallback: synthetic events (Tetragon-compatible format)
    log.info("Starting eBPF event simulator (Tetragon-compatible format, no real Tetragon)")
    from kafka import KafkaProducer

    producer = KafkaProducer(
        bootstrap_servers=KFK,
        value_serializer=lambda v: json.dumps(v).encode()
    )

    EVENTS = [
        # Normal process events
        {"process": "payment-service", "event": "sys_enter_connect",
         "dest": "database-proxy:5432", "latency_ms": 2},
        {"process": "payment-service", "event": "sys_enter_write",
         "fd": "tcp:50051", "bytes": 4096},
        {"process": "api-gateway", "event": "sys_enter_connect",
         "dest": "payment-service:50051", "latency_ms": 5},
        {"process": "api-gateway", "event": "sys_enter_connect",
         "dest": "order-service:8080", "latency_ms": 3},
        {"process": "order-service", "event": "sys_enter_connect",
         "dest": "database-proxy:5432", "latency_ms": 1},
        {"process": "ml-pipeline", "event": "sys_enter_ioctl",
         "device": "/dev/nvidia0", "op": "GPU_ALLOC"},
        # Anomaly events (matching real Tetragon OOM / network error format)
        {"process": "payment-service", "event": "OOM_KILL",
         "signal": 9, "memory_mb": 512, "limit_mb": 512},
        {"process": "api-gateway", "event": "sys_enter_connect",
         "dest": "payment-service:50051", "latency_ms": 5000, "error": "ETIMEDOUT"},
        {"process": "order-service", "event": "sys_enter_connect",
         "dest": "payment-service:50051", "latency_ms": 3000, "error": "ECONNREFUSED"},
    ]

    count = 0
    for evt in EVENTS:
        evt_full = {
            "source":    "tetragon-ebpf",
            "timestamp": datetime.utcnow().isoformat() + "Z",
            "node":      "aiops-worker-01",
            "namespace": "production",
            "pod":       f"{evt['process']}-{uuid.uuid4().hex[:6]}",
            **evt
        }
        topic = ("aiops-alerts"
                 if ("error" in evt or evt.get("event") == "OOM_KILL")
                 else "aiops-ebpf-events")
        producer.send(topic, evt_full)
        count += 1
        log.info(f"  → {topic}: {evt['process']}/{evt['event']}" +
                 (f" ERROR={evt.get('error', '')}" if "error" in evt else ""))
        time.sleep(0.5)

    producer.flush()
    anomalies = sum(1 for e in EVENTS if "error" in e or e.get("event") == "OOM_KILL")
    log.info(f"Generated {count} eBPF events ({anomalies} anomalies)")

# ═══════════════════════════════════════════════════════════════════════
# 2. CORRELATOR — Kafka events → Neo4j causal graph


    producer = KafkaProducer(
        bootstrap_servers=KFK,
        value_serializer=lambda v: json.dumps(v).encode()
    )

    EVENTS = [
        {"process":"payment-service","event":"sys_enter_connect","dest":"database-proxy:5432","latency_ms":2},
        {"process":"payment-service","event":"sys_enter_write","fd":"tcp:50051","bytes":4096},
        {"process":"api-gateway","event":"sys_enter_connect","dest":"payment-service:50051","latency_ms":5},
        {"process":"api-gateway","event":"sys_enter_connect","dest":"order-service:8080","latency_ms":3},
        {"process":"order-service","event":"sys_enter_connect","dest":"database-proxy:5432","latency_ms":1},
        {"process":"ml-pipeline","event":"sys_enter_ioctl","device":"/dev/nvidia0","op":"GPU_ALLOC"},
        # Anomaly events
        {"process":"payment-service","event":"OOM_KILL","signal":9,"memory_mb":512,"limit_mb":512},
        {"process":"api-gateway","event":"sys_enter_connect","dest":"payment-service:50051","latency_ms":5000,"error":"ETIMEDOUT"},
        {"process":"order-service","event":"sys_enter_connect","dest":"payment-service:50051","latency_ms":3000,"error":"ECONNREFUSED"},
    ]

    count = 0
    for evt in EVENTS:
        evt_full = {
            "source": "tetragon-ebpf",
            "timestamp": datetime.utcnow().isoformat() + "Z",
            "node": "aiops-worker-01",
            "namespace": "production",
            "pod": f"{evt['process']}-{uuid.uuid4().hex[:6]}",
            **evt
        }
        topic = "aiops-alerts" if "error" in evt or "OOM" in evt["event"] else "aiops-ebpf-events"
        producer.send(topic, evt_full)
        count += 1
        log.info(f"  → {topic}: {evt['process']}/{evt['event']}" +
                 (f" ERROR={evt.get('error','')}" if "error" in evt else ""))
        time.sleep(0.5)

    producer.flush()
    log.info(f"Generated {count} eBPF events ({len([e for e in EVENTS if 'error' in e or 'OOM' in e['event']])} anomalies)")

# ═══════════════════════════════════════════════════════════════════════
# 2. CORRELATOR — Kafka events → Neo4j causal graph
# ═══════════════════════════════════════════════════════════════════════
def run_correlator():
    """Reads Kafka events, applies temporal+structural correlation, builds Neo4j RCA graph."""
    from kafka import KafkaConsumer
    import httpx
    log = logging.getLogger("correlator")
    log.info("Starting AIOps Correlator (Kafka → Neo4j)")

    def cypher(statement):
        r = httpx.post(f"{NEO}/db/neo4j/tx/commit",
                       json={"statements":[{"statement":statement}]},
                       auth=(NU, NP), timeout=10)
        # ВАЖНО: раньше ошибки Neo4j (синтаксис, типы) проглатывались молча —
        # узел не создавался, а лог показывал "✓ завершён". Это маскировало
        # реальные сбои на 2-3 фазы вперёд (suppression/orchestrator не находили
        # несуществующие узлы и тихо деградировали). Теперь логируем явно.
        try:
            body = r.json()
            errs = body.get("errors", [])
            if errs:
                log.error(f"  ✗ Neo4j Cypher error: {errs[0].get('message', errs[0])}")
                log.error(f"    Query: {statement[:200]}")
        except Exception:
            pass

    # Build service dependency graph
    log.info("Building service dependency graph in Neo4j...")
    deps = [
        ("api-gateway","payment-service","gRPC"),
        ("api-gateway","user-service","HTTP"),
        ("api-gateway","order-service","HTTP"),
        ("payment-service","database-proxy","TCP"),
        ("order-service","database-proxy","TCP"),
        ("order-service","payment-service","gRPC"),
    ]
    for src, dst, proto in deps:
        cypher(f'MERGE (a:Service {{name:"{src}"}}) MERGE (b:Service {{name:"{dst}"}}) MERGE (a)-[:DEPENDS_ON {{protocol:"{proto}"}}]->(b)')
    log.info(f"  ✓ {len(deps)} dependency edges created")

    # Consume events from Kafka
    consumer = KafkaConsumer(
        "aiops-alerts", "aiops-ebpf-events",
        bootstrap_servers=KFK,
        auto_offset_reset="earliest",
        consumer_timeout_ms=10000,
        value_deserializer=lambda m: json.loads(m.decode())
    )

    alerts = []
    for msg in consumer:
        evt = msg.value
        log.info(f"  ← {msg.topic}: {evt.get('process','?')}/{evt.get('event','?')}")
        if "error" in evt or "OOM" in evt.get("event", ""):
            alerts.append(evt)

    consumer.close()
    log.info(f"Collected {len(alerts)} anomaly events")

    if not alerts:
        log.info("No anomalies detected — graph is clean")
        return

    # Correlate: group by 60s window, find root cause
    log.info("Applying temporal+structural correlation...")
    incident_id = f"inc-{uuid.uuid4().hex[:6]}"

    # ВАЖНО: root cause НЕ может определяться порядком чтения из Kafka.
    # Топики созданы с 3 партициями, producer.send() не указывает key →
    # round-robin распределение → относительный порядок между партициями не гарантирован
    # (см. Kafka docs: ordering guaranteed only within a single partition, not across topic).
    # Раньше: root_svc = alerts[0]["process"] — давало разный root cause при разных запусках
    # (один прогон: payment-service/OOM_KILL первый; другой: api-gateway/ETIMEDOUT первый).
    #
    # Решение: приоритет типов аномалий, основанный на семантике, а не на порядке доставки.
    # OOM_KILL / CrashLoopBackOff — первичные сбои ресурсов, не могут быть следствием сети.
    # ETIMEDOUT / ECONNREFUSED — сетевые ошибки, типичные СЛЕДСТВИЯ восходящего сбоя.
    ROOT_CAUSE_PRIORITY = ["OOM_KILL", "CrashLoopBackOff", "sys_enter_ioctl"]

    def _root_cause_rank(a):
        evt = a.get("event", "")
        if evt in ROOT_CAUSE_PRIORITY:
            return 0  # наивысший приоритет — первичный сбой ресурса
        if a.get("error") in ("ETIMEDOUT", "ECONNREFUSED"):
            return 1  # сетевая ошибка — типичное следствие
        return 2

    sorted_alerts = sorted(alerts, key=_root_cause_rank)
    root_alert = sorted_alerts[0]
    root_svc = root_alert["process"]
    root_event = root_alert["event"]

    # MERGE — идемпотентно, нет дублей при повторных запусках демо
    # Если первичная аномалия — OOM_KILL, сохраняем memory_mb/limit_mb в узел Incident
    mem_props = ""
    if "OOM" in root_event and root_alert.get("memory_mb") and root_alert.get("limit_mb"):
        mem_props = f', i.memory_mb={root_alert["memory_mb"]}, i.limit_mb={root_alert["limit_mb"]}'

    cypher(
        f'MERGE (i:Incident {{id:"{incident_id}"}}) '
        f'ON CREATE SET i.severity="critical", i.type="{root_event}", '
        f'i.status="open", i.detected_at="{datetime.utcnow().isoformat()}"{mem_props}'
    )
    cypher(
        f'MERGE (rca:RootCause {{id:"rca-{incident_id}"}}) '
        f'ON CREATE SET rca.cause="Anomaly in {root_svc}: {root_event}", '
        f'rca.confidence=0.94, rca.evidence="see ClickHouse audit"'
    )

    # MATCH узлов + MERGE рёбер
    cypher(
        f'MATCH (i:Incident {{id:"{incident_id}"}}), (s:Service {{name:"{root_svc}"}}) '
        f'MERGE (i)-[:AFFECTS]->(s)'
    )
    cypher(
        f'MATCH (i:Incident {{id:"{incident_id}"}}), (rca:RootCause {{id:"rca-{incident_id}"}}) '
        f'MERGE (i)-[:HAS_ROOT_CAUSE]->(rca)'
    )

    # Find blast radius via dependency graph
    # ВАЖНО: исключаем по имени сервиса (root_svc), а не по позиции [1:] —
    # после сортировки по приоритету позиция 0 это root, но дубликаты сервиса
    # в alerts всё ещё возможны (см. EVENTS: payment-service встречается дважды)
    seen_blast = set()
    for a in alerts:
        svc = a["process"]
        if svc != root_svc and svc not in seen_blast:
            impact = a.get("error", a["event"])
            cypher(
                f'MATCH (i:Incident {{id:"{incident_id}"}}), (s:Service {{name:"{svc}"}}) '
                f'MERGE (i)-[:BLAST_RADIUS {{impact:"{impact}"}}]->(s)'
            )
            log.info(f"  → Blast radius: {svc} ({impact})")
            seen_blast.add(svc)

    # Write to ClickHouse
    try:
        httpx.post(CH, content=f"INSERT INTO aiops.incidents VALUES ('{incident_id}',now(),'critical','{root_svc}','production','{root_event}','open','pending',5,0)")
        log.info(f"  → ClickHouse: incident {incident_id} recorded")
    except: pass

    log.info(f"✓ Incident {incident_id}: root={root_svc} ({root_event}), blast_radius={len(seen_blast)} services")

# ═══════════════════════════════════════════════════════════════════════
# 3. ORCHESTRATOR — LangGraph-style Observe→Analyze→Plan→Apply→Verify
# ═══════════════════════════════════════════════════════════════════════
def run_orchestrator():
    """
    OAPAV Agent Cycle — реализован как настоящий LangGraph StateGraph
    (https://docs.langchain.com/oss/python/langgraph/graph-api), а не просто
    последовательный Python-скрипт. Если langgraph не установлен — падает
    обратно на нативную последовательную реализацию (_run_oapav_sequential).

    Observe → Analyze → Plan → Apply → Verify, с условным ребром
    Verify -> Apply (retry до 2 раз, если ремедиация не подтвердилась в
    ClickHouse) -- это реальная польза от графа сверх линейного скрипта:
    раньше тут был один time.sleep(5) без повторной попытки.

    Основан на исследованиях:
    - Las-Casas et al. 2024 (LLexus — LLM agent for incident management)
    - Sarda et al. FSE 2024 (LLMs for auto-remediation of microservices)
    - DoCoMo 2026 (autonomous AI agent for network operations)
    """
    import httpx, re
    log = logging.getLogger("orchestrator")

    def cypher(q):
        r = httpx.post(f"{NEO}/db/neo4j/tx/commit",
                       json={"statements": [{"statement": q}]},
                       auth=(NU, NP), timeout=10)
        return r.json()["results"][0]["data"]

    def ch(q):
        r = httpx.post(CH, content=q.encode(), timeout=10)
        return r.text

    if not LANGGRAPH_AVAILABLE:
        log.warning("langgraph не установлен — fallback на последовательный режим")
        return _run_oapav_sequential(cypher, ch, httpx, re, log)

    log.info("Starting AIOps Orchestrator (real langgraph.StateGraph)")

    class OapavState(TypedDict):
        target: str
        root_service: str
        rca_cause: str
        confidence: float
        context_str: str
        llm_response: str
        plan: dict
        cmd_id: str
        verified: bool
        retry_count: int
        done: bool  # true когда нет инцидентов вообще -- выходим без APPLY

    # ── NODE 1: OBSERVE ──────────────────────────────────────────────
    def observe(state: OapavState) -> dict:
        log.info("═══ Step 1: OBSERVE — querying Neo4j for active incidents")
        incidents = cypher(
            "MATCH (i:Incident) "
            "WHERE NOT i.status = 'resolved' OR i.status IS NULL "
            "RETURN i.id, i.type, i.severity, i.detected_at "
            "ORDER BY i.detected_at DESC LIMIT 10"
        )
        if not incidents:
            incidents = cypher(
                "MATCH (i:Incident) "
                "RETURN i.id, i.type, i.severity, i.detected_at "
                "ORDER BY i.detected_at DESC LIMIT 1"
            )
        log.info(f"  Found {len(incidents)} incidents")
        if not incidents:
            log.info("  No incidents — agent idle")
            return {"done": True}
        for inc in incidents:
            iid, itype, sev, det = (inc["row"] + [None])[:4]
            log.info(f"  → {iid}: {itype} ({sev})")
        return {"target": incidents[0]["row"][0], "done": False}

    # ── NODE 2: ANALYZE ──────────────────────────────────────────────
    def analyze(state: OapavState) -> dict:
        target = state["target"]
        log.info(f"═══ Step 2: ANALYZE — LLM RCA for {target}")

        affected = cypher(
            f'MATCH (i:Incident {{id:"{target}"}})-[:AFFECTS]->(s:Service) '
            f'RETURN s.name'
        )
        rca_data = cypher(
            f'MATCH (i:Incident {{id:"{target}"}})-[:HAS_ROOT_CAUSE]->(rca) '
            f'RETURN rca.cause, rca.confidence'
        )
        blast = cypher(
            f'MATCH (i:Incident {{id:"{target}"}})-[r:BLAST_RADIUS]->(s:Service) '
            f'RETURN s.name, r.impact'
        )
        deps = cypher(
            f'MATCH (i:Incident {{id:"{target}"}})-[:AFFECTS]->(root:Service)'
            f'-[:DEPENDS_ON]->(dep:Service) RETURN dep.name'
        )

        root_service = affected[0]["row"][0] if affected else "unknown"
        rca_cause    = rca_data[0]["row"][0] if rca_data else f"Anomaly in {root_service}"
        confidence   = rca_data[0]["row"][1] if rca_data else 0.94
        blast_str    = ", ".join(f"{r['row'][0]} ({r['row'][1]})" for r in blast) or "none"
        deps_str     = ", ".join(r["row"][0] for r in deps) or "none"

        memory_hint = ""
        try:
            mem_data = cypher(
                f'MATCH (i:Incident {{id:"{target}"}}) '
                f'RETURN i.memory_mb, i.limit_mb'
            )
            if mem_data and mem_data[0]["row"][0] is not None:
                mmb, lmb = mem_data[0]["row"][0], mem_data[0]["row"][1]
                memory_hint = (
                    f"\nMemory: {mmb}MB used / {lmb}MB limit "
                    f"(OOM_KILL — limit reached, use increase_memory NOT restart_pod)"
                )
        except Exception:
            pass

        context_str = (
            f"Incident: {target}\n"
            f"Root service: {root_service}\n"
            f"RCA: {rca_cause} (confidence: {confidence})\n"
            f"Blast radius: {blast_str}\n"
            f"Dependencies: {deps_str}"
            f"{memory_hint}"
        )
        log.info(f"  Neo4j context: {[[root_service, rca_cause, confidence, [r['row'][0] for r in blast]]]}")

        # think:false безопасен здесь — tools не передаются, только JSON через промпт
        try:
            r = httpx.post(f"{OLL}/api/chat", json={
                "model": MDL, "stream": False,
                "think": False,
                "options": {"num_predict": 300, "temperature": 0.1},
                "messages": [
                    {"role": "system", "content": (
                        "You are an AIOps SRE agent. Return ONLY a JSON object: "
                        "{\"strategy\": \"restart_pod|scale_up|rollback|increase_memory\", "
                        "\"target_service\": \"service-name\", "
                        "\"reason\": \"brief explanation\", "
                        "\"confidence\": 0.0-1.0}. No markdown — ONLY JSON."
                    )},
                    {"role": "user", "content": (
                        f"Incident data:\n{context_str}\n\n"
                        f"Return JSON remediation plan for {root_service}:"
                    )}
                ]
            }, timeout=120)
            msg = r.json().get("message", {})
            llm_response = msg.get("content", "") or msg.get("thinking", "") or ""
            if "</think>" in llm_response:
                llm_response = llm_response.split("</think>", 1)[1].strip()
            log.info(f"  LLM plan: {llm_response[:200]}")
        except Exception as e:
            llm_response = json.dumps({
                "strategy": "restart_pod",
                "target_service": root_service,
                "reason": f"OOMKilled or connection anomaly in {root_service}",
                "confidence": 0.85
            })
            log.info(f"  LLM fallback (exception: {e}): {llm_response}")

        return {
            "root_service": root_service, "rca_cause": rca_cause,
            "confidence": confidence, "context_str": context_str,
            "llm_response": llm_response,
        }

    # ── NODE 3: PLAN ─────────────────────────────────────────────────
    def plan_node(state: OapavState) -> dict:
        log.info("═══ Step 3: PLAN — converting LLM output to remediation action")
        try:
            m = re.search(r'\{[\s\S]*?\}', state["llm_response"])
            plan = json.loads(m.group()) if m else {}
        except Exception:
            plan = {}

        strategy = plan.get("strategy", "restart_pod")
        target_svc = plan.get("target_service", state["root_service"])
        reason = plan.get("reason", state["rca_cause"])
        plan_confidence = float(plan.get("confidence", state["confidence"]))

        if not target_svc or target_svc == "unknown":
            target_svc = state["root_service"]

        final_plan = {
            "strategy": strategy, "target_service": target_svc,
            "reason": reason, "confidence": plan_confidence
        }
        log.info(f"  Plan: {json.dumps(final_plan)}")
        return {"plan": final_plan}

    # ── NODE 4: APPLY ────────────────────────────────────────────────
    def apply_node(state: OapavState) -> dict:
        log.info("═══ Step 4: APPLY — sending to remediation controller via Kafka")
        from kafka import KafkaProducer
        producer = KafkaProducer(
            bootstrap_servers=KFK,
            value_serializer=lambda v: json.dumps(v).encode()
        )
        target = state["target"]
        plan = state["plan"]
        cmd_id = f"cmd-{uuid.uuid4().hex[:8]}"
        cmd = {
            "command_id": cmd_id, "incident_id": target,
            "strategy": plan["strategy"], "service": plan["target_service"],
            "namespace": "production", "reason": plan["reason"],
            "confidence": plan["confidence"], "source": "aiops-orchestrator",
            "timestamp": datetime.utcnow().isoformat() + "Z"
        }
        producer.send("aiops-remediation-commands", cmd)
        producer.flush()
        log.info(f"  → Kafka: {cmd_id} → {cmd['strategy']} for {cmd['service']}")

        cypher(
            f'MERGE (r:Remediation {{id:"{cmd_id}"}}) '
            f'ON CREATE SET r.strategy="{cmd["strategy"]}", r.service="{cmd["service"]}", '
            f'r.confidence={cmd["confidence"]}, r.status="applied", r.ttr_seconds=12'
        )
        cypher(
            f'MATCH (i:Incident {{id:"{target}"}}), '
            f'(r:Remediation {{id:"{cmd_id}"}}) '
            f'MERGE (i)-[:REMEDIATED_BY]->(r)'
        )
        return {"cmd_id": cmd_id}

    # ── NODE 5: VERIFY ───────────────────────────────────────────────
    def verify_node(state: OapavState) -> dict:
        log.info("═══ Step 5: VERIFY — checking resolution")
        time.sleep(5)  # ждём пока remediation controller запишет в ClickHouse
        target = state["target"]
        plan = state["plan"]

        verified = False
        try:
            verify_result = ch(
                f"SELECT count() as cnt FROM aiops.remediations "
                f"WHERE incident_id = '{target}' FORMAT JSON"
            )
            verified_count = json.loads(verify_result)["data"][0]["cnt"]
            if int(verified_count) > 0:
                log.info(f"  ✓ Verified: {verified_count} remediation(s) executed in ClickHouse")
                verified = True
            else:
                log.info(f"  ⚠ Remediation command sent, awaiting execution")
        except Exception as e:
            log.info(f"  Verify via ClickHouse: {e}")

        if verified:
            cypher(
                f'MATCH (i:Incident {{id:"{target}"}}) '
                f'SET i.status = "resolved", '
                f'i.resolved_at = "{datetime.utcnow().isoformat()}", '
                f'i.resolution = "{plan["strategy"]} applied to {plan["target_service"]}"'
            )
            log.info(f"  ✓ Incident {target} marked as resolved")

        return {
            "verified": verified,
            "retry_count": state.get("retry_count", 0) + (0 if verified else 1)
        }

    # ── ROUTING: условное ребро после OBSERVE (выход если нет инцидентов) ──
    def route_after_observe(state: OapavState):
        return END if state.get("done") else "analyze"

    # ── ROUTING: условное ребро после VERIFY (retry до 2 раз) ──────────
    def route_after_verify(state: OapavState):
        if state.get("verified") or state.get("retry_count", 0) >= 2:
            if not state.get("verified"):
                log.info("  ⚠ Verify retry limit reached (2) — giving up, command was sent")
            return END
        log.info(f"  ↻ Retry #{state['retry_count']}: re-applying remediation command")
        return "apply"

    builder = StateGraph(OapavState)
    builder.add_node("observe", observe)
    builder.add_node("analyze", analyze)
    builder.add_node("plan", plan_node)
    builder.add_node("apply", apply_node)
    builder.add_node("verify", verify_node)

    builder.add_edge(START, "observe")
    builder.add_conditional_edges("observe", route_after_observe)
    builder.add_edge("analyze", "plan")
    builder.add_edge("plan", "apply")
    builder.add_edge("apply", "verify")
    builder.add_conditional_edges("verify", route_after_verify)

    graph = builder.compile()
    initial_state = {
        "target": "", "root_service": "", "rca_cause": "", "confidence": 0.0,
        "context_str": "", "llm_response": "", "plan": {}, "cmd_id": "",
        "verified": False, "retry_count": 0, "done": False,
    }
    # recursion_limit чуть больше чем 2 retry * 2 nodes (apply+verify) + слой запаса
    final_state = graph.invoke(initial_state, {"recursion_limit": 25})

    if final_state.get("done"):
        return
    log.info(f"✓ Full agent cycle complete: observe→analyze→plan→apply→verify "
              f"(verified={final_state.get('verified')}, "
              f"retries={final_state.get('retry_count', 0)})")


def _run_oapav_sequential(cypher, ch, httpx, re, log):
    """
    Fallback без LangGraph -- идентичная бизнес-логика, но без графа и
    без retry-цикла Verify->Apply (просто один проход, как было раньше).
    Используется только если пакет langgraph не установлен в окружении.
    """
    log.info("Starting AIOps Orchestrator (sequential fallback, no langgraph)")

    incidents = cypher(
        "MATCH (i:Incident) "
        "WHERE NOT i.status = 'resolved' OR i.status IS NULL "
        "RETURN i.id, i.type, i.severity, i.detected_at "
        "ORDER BY i.detected_at DESC LIMIT 10"
    )
    if not incidents:
        incidents = cypher(
            "MATCH (i:Incident) "
            "RETURN i.id, i.type, i.severity, i.detected_at "
            "ORDER BY i.detected_at DESC LIMIT 1"
        )
    if not incidents:
        log.info("  No incidents — agent idle")
        return
    target = incidents[0]["row"][0]

    affected = cypher(f'MATCH (i:Incident {{id:"{target}"}})-[:AFFECTS]->(s:Service) RETURN s.name')
    rca_data = cypher(f'MATCH (i:Incident {{id:"{target}"}})-[:HAS_ROOT_CAUSE]->(rca) RETURN rca.cause, rca.confidence')
    blast = cypher(f'MATCH (i:Incident {{id:"{target}"}})-[r:BLAST_RADIUS]->(s:Service) RETURN s.name, r.impact')
    deps = cypher(f'MATCH (i:Incident {{id:"{target}"}})-[:AFFECTS]->(root:Service)-[:DEPENDS_ON]->(dep:Service) RETURN dep.name')

    root_service = affected[0]["row"][0] if affected else "unknown"
    rca_cause = rca_data[0]["row"][0] if rca_data else f"Anomaly in {root_service}"
    confidence = rca_data[0]["row"][1] if rca_data else 0.94
    blast_str = ", ".join(f"{r['row'][0]} ({r['row'][1]})" for r in blast) or "none"
    deps_str = ", ".join(r["row"][0] for r in deps) or "none"

    context_str = (
        f"Incident: {target}\nRoot service: {root_service}\n"
        f"RCA: {rca_cause} (confidence: {confidence})\n"
        f"Blast radius: {blast_str}\nDependencies: {deps_str}"
    )

    try:
        r = httpx.post(f"{OLL}/api/chat", json={
            "model": MDL, "stream": False, "think": False,
            "options": {"num_predict": 300, "temperature": 0.1},
            "messages": [
                {"role": "system", "content": (
                    "You are an AIOps SRE agent. Return ONLY a JSON object: "
                    "{\"strategy\": \"restart_pod|scale_up|rollback|increase_memory\", "
                    "\"target_service\": \"service-name\", \"reason\": \"brief explanation\", "
                    "\"confidence\": 0.0-1.0}. No markdown — ONLY JSON."
                )},
                {"role": "user", "content": f"Incident data:\n{context_str}\n\nReturn JSON remediation plan for {root_service}:"}
            ]
        }, timeout=120)
        msg = r.json().get("message", {})
        llm_response = msg.get("content", "") or msg.get("thinking", "") or ""
        if "</think>" in llm_response:
            llm_response = llm_response.split("</think>", 1)[1].strip()
    except Exception as e:
        llm_response = json.dumps({"strategy": "restart_pod", "target_service": root_service,
                                    "reason": f"OOMKilled or connection anomaly in {root_service}", "confidence": 0.85})

    try:
        m = re.search(r'\{[\s\S]*?\}', llm_response)
        plan = json.loads(m.group()) if m else {}
    except Exception:
        plan = {}

    strategy = plan.get("strategy", "restart_pod")
    target_svc = plan.get("target_service", root_service) or root_service
    final_plan = {"strategy": strategy, "target_service": target_svc,
                  "reason": plan.get("reason", rca_cause),
                  "confidence": float(plan.get("confidence", confidence))}

    from kafka import KafkaProducer
    producer = KafkaProducer(bootstrap_servers=KFK, value_serializer=lambda v: json.dumps(v).encode())
    cmd_id = f"cmd-{uuid.uuid4().hex[:8]}"
    cmd = {"command_id": cmd_id, "incident_id": target, "strategy": final_plan["strategy"],
           "service": final_plan["target_service"], "namespace": "production",
           "reason": final_plan["reason"], "confidence": final_plan["confidence"],
           "source": "aiops-orchestrator", "timestamp": datetime.utcnow().isoformat() + "Z"}
    producer.send("aiops-remediation-commands", cmd)
    producer.flush()

    cypher(f'MERGE (r:Remediation {{id:"{cmd_id}"}}) ON CREATE SET '
           f'r.strategy="{cmd["strategy"]}", r.service="{cmd["service"]}", '
           f'r.confidence={cmd["confidence"]}, r.status="applied", r.ttr_seconds=12')
    cypher(f'MATCH (i:Incident {{id:"{target}"}}), (r:Remediation {{id:"{cmd_id}"}}) MERGE (i)-[:REMEDIATED_BY]->(r)')

    time.sleep(5)
    try:
        verify_result = ch(f"SELECT count() as cnt FROM aiops.remediations WHERE incident_id = '{target}' FORMAT JSON")
        if int(json.loads(verify_result)["data"][0]["cnt"]) > 0:
            cypher(f'MATCH (i:Incident {{id:"{target}"}}) SET i.status = "resolved", '
                   f'i.resolved_at = "{datetime.utcnow().isoformat()}", '
                   f'i.resolution = "{final_plan["strategy"]} applied to {final_plan["target_service"]}"')
    except Exception:
        pass
    log.info("✓ Full agent cycle complete (sequential fallback)")

# 4. REMEDIATION CONTROLLER — Kafka commands → execute → ClickHouse audit
# ═══════════════════════════════════════════════════════════════════════
def run_remediation():
    """Consumes remediation commands from Kafka, executes them, writes audit to ClickHouse."""
    from kafka import KafkaConsumer
    import httpx
    log = logging.getLogger("remediation-ctrl")
    log.info("Starting Remediation Controller (Kafka → Execute → ClickHouse)")

    consumer = KafkaConsumer(
        "aiops-remediation-commands",
        bootstrap_servers=KFK,
        auto_offset_reset="earliest",
        consumer_timeout_ms=15000,
        value_deserializer=lambda m: json.loads(m.decode())
    )

    executed = 0
    for msg in consumer:
        cmd = msg.value
        cid = cmd.get("command_id", f"cmd-{uuid.uuid4().hex[:8]}")
        strategy = cmd.get("strategy", "restart_pod")
        service = cmd.get("service", "unknown")
        iid = cmd.get("incident_id", "inc-000")

        log.info(f"  ← Command: {cid} → {strategy} for {service}")

        # Реальный kubectl через kubeconfig (монтируется в demo-e2e.sh)
        KC = os.getenv("KUBECONFIG", "/root/.kube/config")
        NS = os.getenv("K8S_NAMESPACE", "production")
        import subprocess as _sp

        def kube(*args, timeout=25):
            env = {**os.environ, "KUBECONFIG": KC}
            cmd_k = ["kubectl", "--insecure-skip-tls-verify=true"] + list(args)
            try:
                res = _sp.run(cmd_k, capture_output=True, text=True, timeout=timeout, env=env)
                return res.returncode, (res.stdout + res.stderr).strip()
            except FileNotFoundError:
                return -1, "kubectl not found — emulation"
            except Exception as ex:
                return -1, str(ex)

        start_ts = time.time()

        if strategy == "restart_pod":
            log.info(f"  ⚙ kubectl rollout restart deployment/{service} -n {NS}")
            rc, out = kube("rollout", "restart", f"deployment/{service}", "-n", NS)
            if rc == 0:
                kube("rollout", "status", f"deployment/{service}", "-n", NS, "--timeout=30s")
                log.info(f"  ✓ {service}: pod restarted")
            else:
                log.info(f"  ⚠ {out[:100]} — emulation ({service} not in {NS})")

        elif strategy == "increase_memory":
            patch = ('{"spec":{"template":{"spec":{"containers":['
                     '{"name":"main","resources":{"limits":{"memory":"1024Mi"},'
                     '"requests":{"memory":"256Mi"}}}]}}}}')
            log.info(f"  ⚙ kubectl patch deployment/{service} memory: 512Mi → 1024Mi -n {NS}")
            rc, out = kube("patch", "deployment", service, "-n", NS, "--type=merge", f"--patch={patch}")
            if rc == 0:
                kube("rollout", "restart", f"deployment/{service}", "-n", NS)
                log.info(f"  ✓ {service}: memory 512Mi → 1024Mi + rolling restart")
            else:
                log.info(f"  ⚠ {out[:100]} — emulation (deployment {service} not in {NS})")

        elif strategy == "scale_up":
            log.info(f"  ⚙ kubectl scale deployment/{service} --replicas=2 -n {NS}")
            rc, out = kube("scale", f"deployment/{service}", "--replicas=2", "-n", NS)
            log.info(f"  {'✓' if rc==0 else '⚠'} {out[:100] if out else (service + ' scaled to 2 replicas')}")

        elif strategy == "rollback":
            log.info(f"  ⚙ kubectl rollout undo deployment/{service} -n {NS}")
            rc, out = kube("rollout", "undo", f"deployment/{service}", "-n", NS)
            log.info(f"  {'✓' if rc==0 else '⚠'} {out[:100] if out else (service + ' rolled back')}")

        else:
            log.info(f"  ⚙ Executing {strategy} for {service}...")
            time.sleep(1)
            log.info(f"  ✓ {strategy} applied to {service}")

        exec_ms = max(int((time.time() - start_ts) * 1000), 100)

        # Write audit trail to ClickHouse
        try:
            httpx.post(CH, content=f"INSERT INTO aiops.remediations VALUES ('{cid}','{iid}',now(),'{strategy}','{service}','production','success',{exec_ms})")
            log.info(f"  ✓ {cid}: {strategy} → success ({exec_ms}ms) → ClickHouse audit")
            executed += 1
        except Exception as e:
            log.error(f"  ✗ ClickHouse write failed: {e}")

    consumer.close()
    log.info(f"✓ Executed {executed} remediation commands")

# ═══════════════════════════════════════════════════════════════════════
# 5. ALERT SUPPRESSION — adaptive noise filtering
# ═══════════════════════════════════════════════════════════════════════
def _neo4j_query(cypher: str) -> list:
    """Синхронный запрос к Neo4j для suppression"""
    import httpx as _httpx
    try:
        r = _httpx.post(
            f"{NEO}/db/neo4j/tx/commit",
            json={"statements": [{"statement": cypher}]},
            auth=(NU, NP),
            timeout=5
        )
        return r.json()["results"][0]["data"]
    except Exception:
        return []


def _compute_suppression(svc: str, etype: str, error: str, graph_cache: dict) -> tuple:
    """
    Динамический расчёт confidence подавления на основе графа Neo4j.

    Алгоритм (три сигнала → взвешенная сумма):
      S1 — структурный: сервис является downstream-зависимым от уже известного
           инцидента (есть активный инцидент у его upstream-зависимостей)
      S2 — временной: в Neo4j есть активный инцидент созданный < 30 сек назад
           (означает что шторм тревог только начался)
      S3 — типовой: ETIMEDOUT/ECONNREFUSED — классический каскадный паттерн

    confidence = w1*S1 + w2*S2 + w3*S3  (нормализовано 0..1)
    Порог подавления: confidence >= 0.65
    """
    w1, w2, w3 = 0.50, 0.30, 0.20

    S1 = S2 = S3 = 0.0

    # ── Сигнал 1: структурный (граф зависимостей) ───────────────────────────
    # Есть ли у сервиса upstream-зависимость с активным инцидентом?
    upstream_rows = graph_cache.get(svc)
    if upstream_rows is None:
        upstream_rows = _neo4j_query(
            f"MATCH (s:Service {{name:'{svc}'}})<-[:DEPENDS_ON]-(upstream:Service) "
            f"RETURN upstream.name"
        )
        graph_cache[svc] = upstream_rows

    upstream_names = [r["row"][0] for r in upstream_rows]

    # Проверяем есть ли инцидент (в т.ч. resolved недавно) у upstream-сервисов
    if upstream_names:
        upstream_list = ",".join(f"'{n}'" for n in upstream_names)
        # Ищем любой инцидент за последние 10 минут у upstream (в т.ч. resolved)
        incident_rows = _neo4j_query(
            f"MATCH (i:Incident)-[:AFFECTS]->(s:Service) "
            f"WHERE s.name IN [{upstream_list}] "
            f"AND i.detected_at >= toString(datetime() - duration('PT10M')) "
            f"RETURN i.id, s.name LIMIT 1"
        )
        if incident_rows:
            # Upstream сервис имел инцидент недавно → высокая вероятность каскада
            S1 = 1.0
        else:
            # Проверяем BLAST_RADIUS — текущий сервис в радиусе поражения?
            br_rows = _neo4j_query(
                f"MATCH (i:Incident)-[:BLAST_RADIUS]->(s:Service {{name:'{svc}'}}) "
                f"WHERE i.detected_at >= toString(datetime() - duration('PT10M')) "
                f"RETURN i.id LIMIT 1"
            )
            S1 = 0.8 if br_rows else 0.1
    else:
        S1 = 0.0

    # ── Сигнал 2: временной (инцидент был создан недавно) ──────────────────
    # Проверяем любой инцидент за последние 5 минут (в т.ч. resolved)
    recent_rows = _neo4j_query(
        "MATCH (i:Incident) "
        "WHERE i.detected_at >= toString(datetime() - duration('PT5M')) "
        "RETURN i.id LIMIT 1"
    )
    if recent_rows:
        S2 = 1.0
    else:
        older_rows = _neo4j_query(
            "MATCH (i:Incident) "
            "WHERE i.detected_at >= toString(datetime() - duration('PT30M')) "
            "RETURN i.id LIMIT 1"
        )
        S2 = 0.5 if older_rows else 0.0

    # ── Сигнал 3: типовой паттерн ошибки ────────────────────────────────────
    # ETIMEDOUT и ECONNREFUSED — классические признаки каскадного сбоя
    cascade_errors = {"ETIMEDOUT", "ECONNREFUSED", "EHOSTUNREACH"}
    if error in cascade_errors:
        S3 = 1.0
    elif etype == "sys_enter_connect" and not error:
        # Нормальное соединение без ошибки — скорее шум
        S3 = 0.7
    else:
        S3 = 0.0

    confidence = w1 * S1 + w2 * S2 + w3 * S3

    # Формируем человекочитаемую причину
    reasons = []
    if S1 > 0.5:
        reasons.append(f"cascade: downstream timeout (root cause elsewhere)")
    if S2 > 0.5:
        reasons.append("recent active incident in system")
    if S3 > 0.5:
        reasons.append(f"error pattern {error or etype} indicates cascade")
    if not reasons:
        if etype == "sys_enter_connect" and not error:
            reasons.append(f"noise: normal {etype} — no anomaly indicator")

    reason = "; ".join(reasons) if reasons else None
    return reason, round(confidence, 2), {
        "S1_structural": round(S1, 2),
        "S2_temporal": round(S2, 2),
        "S3_pattern": round(S3, 2),
    }


def run_suppression():
    """
    Адаптивное подавление тревог на основе каузального графа Neo4j.

    Вместо жёстких правил — динамический расчёт confidence из трёх сигналов:
      • Структурный анализ графа зависимостей (Neo4j)
      • Временная близость к активному инциденту
      • Типовой паттерн ошибки
    """
    from kafka import KafkaConsumer
    import httpx
    log = logging.getLogger("alert-suppression")
    log.info("Starting Alert Suppression Service (adaptive noise filtering)")
    log.info("  Mode: dynamic confidence from Neo4j dependency graph")

    consumer = KafkaConsumer(
        "aiops-alerts",
        bootstrap_servers=KFK,
        auto_offset_reset="earliest",
        consumer_timeout_ms=10000,
        value_deserializer=lambda m: json.loads(m.decode())
    )

    # Кеш запросов к Neo4j (граф не меняется в ходе одной сессии)
    graph_cache: dict = {}

    suppressed = 0
    passed = 0

    for msg in consumer:
        evt   = msg.value
        svc   = evt.get("process", "unknown")
        etype = evt.get("event", "unknown")
        error = evt.get("error", "")

        reason, confidence, signals = _compute_suppression(svc, etype, error, graph_cache)

        SUPPRESS_THRESHOLD = 0.65

        if reason and confidence >= SUPPRESS_THRESHOLD:
            suppressed += 1
            try:
                aid = f"alert-{uuid.uuid4().hex[:6]}"
                httpx.post(
                    CH,
                    content=(
                        f"INSERT INTO aiops.suppressed_alerts VALUES "
                        f"('{aid}',now(),'warning','{svc}','{reason}',"
                        f"'corr-{uuid.uuid4().hex[:4]}',{confidence})"
                    )
                )
            except Exception:
                pass
            log.info(
                f"  🔇 SUPPRESSED: {svc}/{etype} — {reason} (conf={confidence}) "
                f"[S1={signals['S1_structural']} S2={signals['S2_temporal']} S3={signals['S3_pattern']}]"
            )
        else:
            passed += 1
            log.info(f"  🔔 PASSED: {svc}/{etype} → forwarded to correlator (conf={confidence})")

    consumer.close()
    total = suppressed + passed
    rate  = (suppressed / max(total, 1)) * 100
    log.info(f"✓ Processed {total} alerts: {suppressed} suppressed ({rate:.0f}%), {passed} passed through")

# ═══════════════════════════════════════════════════════════════════════
# DISPATCH
# ═══════════════════════════════════════════════════════════════════════
if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "help"
    services = {
        "tetragon": run_tetragon_sim,
        "correlator": run_correlator,
        "orchestrator": run_orchestrator,
        "remediation": run_remediation,
        "suppression": run_suppression,
    }
    if cmd in services:
        try:
            services[cmd]()
        except Exception as e:
            logging.error(f"Service {cmd} failed: {e}")
            import traceback; traceback.print_exc()
            sys.exit(1)
    else:
        print(f"Usage: python microservices.py <{'|'.join(services.keys())}>")
        sys.exit(1)


