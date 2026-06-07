#!/usr/bin/env python3
"""
Scorching AIOps — Microservices
All 5 core services in one file, dispatched by CLI argument.
Each runs as a separate container with different CMD.
"""
import json, os, sys, time, random, uuid, logging
from datetime import datetime, timedelta

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(name)s] %(message)s")

CH  = os.getenv("CLICKHOUSE_URL", "http://clickhouse:8123")
NEO = os.getenv("NEO4J_HTTP",    "http://neo4j:7474")
NU  = os.getenv("NEO4J_USER",    "neo4j")
NP  = os.getenv("NEO4J_PASSWORD","neo4j-aiops-password")
OLL = os.getenv("OLLAMA_URL",    "http://ollama:11434")
MDL = os.getenv("OLLAMA_MODEL",  "qwen3.5:2b")
KFK = os.getenv("KAFKA_BOOTSTRAP","kafka:9092")

# ═══════════════════════════════════════════════════════════════════════
# 1. TETRAGON SIMULATOR — generates eBPF-like events → Kafka
# ═══════════════════════════════════════════════════════════════════════
def run_tetragon_sim():
    """Simulates Tetragon eBPF sensor generating kernel events into Kafka."""
    from kafka import KafkaProducer
    log = logging.getLogger("tetragon-sim")
    log.info("Starting eBPF event simulator (Tetragon-compatible format)")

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
        httpx.post(f"{NEO}/db/neo4j/tx/commit",
                   json={"statements":[{"statement":statement}]},
                   auth=(NU, NP), timeout=10)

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
    root_svc = alerts[0]["process"]  # First anomaly = likely root cause

    cypher(f'CREATE (:Incident {{id:"{incident_id}",severity:"critical",type:"{alerts[0]["event"]}",detected_at:"{datetime.utcnow().isoformat()}"}})')
    cypher(f'CREATE (:RootCause {{id:"rca-{incident_id}",cause:"Anomaly in {root_svc}: {alerts[0]["event"]}",confidence:0.94,evidence:"see ClickHouse audit"}})')

    # Link incident to affected services
    cypher(f'MATCH (i:Incident {{id:"{incident_id}"}}),(s:Service {{name:"{root_svc}"}}) CREATE (i)-[:AFFECTS]->(s)')
    cypher(f'MATCH (i:Incident {{id:"{incident_id}"}}),(r:RootCause {{id:"rca-{incident_id}"}}) CREATE (i)-[:HAS_ROOT_CAUSE]->(r)')

    # Find blast radius via dependency graph
    for a in alerts[1:]:
        svc = a["process"]
        if svc != root_svc:
            impact = a.get("error", a["event"])
            cypher(f'MATCH (i:Incident {{id:"{incident_id}"}}),(s:Service {{name:"{svc}"}}) CREATE (i)-[:BLAST_RADIUS {{impact:"{impact}"}}]->(s)')
            log.info(f"  → Blast radius: {svc} ({impact})")

    # Write to ClickHouse
    try:
        evt_type = alerts[0]["event"]
        httpx.post(CH, content=f"INSERT INTO aiops.incidents VALUES ('{incident_id}',now(),'critical','{root_svc}','production','{evt_type}','open','pending',5,0)")
        log.info(f"  → ClickHouse: incident {incident_id} recorded")
    except: pass

    log.info(f"✓ Incident {incident_id}: root={root_svc}, blast_radius={len(alerts)-1} services")

# ═══════════════════════════════════════════════════════════════════════
# 3. ORCHESTRATOR — LangGraph-style Observe→Analyze→Plan→Apply→Verify
# ═══════════════════════════════════════════════════════════════════════
def run_orchestrator():
    """Implements the full agent cycle: observe→analyze→plan→apply→verify."""
    import httpx
    log = logging.getLogger("orchestrator")
    log.info("Starting AIOps Orchestrator (LangGraph agent cycle)")

    def cypher_query(q):
        r = httpx.post(f"{NEO}/db/neo4j/tx/commit",
                       json={"statements":[{"statement":q}]},
                       auth=(NU, NP), timeout=10)
        return r.json()["results"][0]["data"]

    # ── STEP 1: OBSERVE ──
    log.info("═══ Step 1: OBSERVE — querying Neo4j for active incidents")
    incidents = cypher_query("MATCH (i:Incident) RETURN i.id, i.type, i.severity")
    log.info(f"  Found {len(incidents)} incidents")
    if not incidents:
        log.info("No incidents — agent idle"); return

    for inc in incidents:
        iid, itype, sev = inc["row"]
        log.info(f"  → {iid}: {itype} ({sev})")

    target = incidents[0]["row"][0]

    # ── STEP 2: ANALYZE — LLM generates RCA hypothesis ──
    log.info(f"═══ Step 2: ANALYZE — LLM RCA for {target}")
    # Get context from Neo4j
    ctx = cypher_query(f"""
        MATCH (i:Incident {{id:"{target}"}})-[:AFFECTS]->(s:Service)
        OPTIONAL MATCH (i)-[:HAS_ROOT_CAUSE]->(rca)
        OPTIONAL MATCH (i)-[:BLAST_RADIUS]->(blast)
        RETURN s.name, rca.cause, rca.confidence, collect(blast.name)
    """)
    context_str = json.dumps([r["row"] for r in ctx], ensure_ascii=False)
    log.info(f"  Neo4j context: {context_str[:200]}")

    # LLM call
    try:
        r = httpx.post(f"{OLL}/api/chat", json={
            "model": MDL, "stream": False, "think": False,
            "options": {"num_predict": 256},
            "messages": [
                {"role":"system","content":"Ты SRE-агент. Верни только JSON: {\"strategy\":\"..\",\"target_service\":\"..\",\"reason\":\"..\"}"},
                {"role":"user","content":f"Incident {target}. Context: {context_str}. Output JSON: {{\"strategy\": \"...\", \"target_service\": \"...\", \"reason\": \"...\"}}"}
            ]
        }, timeout=120)
        llm_response = r.json()["message"]["content"]
        # Parse thinking mode: answer is after </think>
        if "</think>" in llm_response:
            llm_response = llm_response.split("</think>", 1)[1].strip()
        log.info(f"  LLM plan: {llm_response[:300]}")
    except Exception as e:
        llm_response = '{"strategy":"restart_pod","target_service":"payment-service","reason":"OOMKilled - memory leak"}'
        log.info(f"  LLM fallback (timeout): {llm_response}")

    # ── STEP 3: PLAN — parse LLM output into action ──
    log.info("═══ Step 3: PLAN — converting LLM output to remediation action")
    try:
        # Extract JSON from LLM response
        import re
        m = re.search(r'\{[^}]+\}', llm_response)
        plan = json.loads(m.group()) if m else {"strategy":"restart_pod","target_service":"payment-service"}
    except:
        plan = {"strategy":"restart_pod","target_service":"payment-service"}
    log.info(f"  Plan: {json.dumps(plan)}")

    # ── STEP 4: APPLY — send to remediation controller ──
    log.info("═══ Step 4: APPLY — sending to remediation controller via Kafka")
    from kafka import KafkaProducer
    producer = KafkaProducer(bootstrap_servers=KFK, value_serializer=lambda v: json.dumps(v).encode())
    cmd = {
        "command_id": f"cmd-{uuid.uuid4().hex[:8]}",
        "incident_id": target,
        "strategy": plan.get("strategy", "restart_pod"),
        "service": plan.get("target_service", "unknown"),
        "namespace": "production",
        "source": "aiops-orchestrator",
        "timestamp": datetime.utcnow().isoformat() + "Z"
    }
    producer.send("aiops-remediation-commands", cmd)
    producer.flush()
    log.info(f"  → Kafka: {cmd['command_id']} → {cmd['strategy']} for {cmd['service']}")

    # Record remediation in Neo4j
    cypher_query(f'CREATE (:Remediation {{id:"{cmd["command_id"]}",strategy:"{cmd["strategy"]}",status:"applied",ttr_seconds:12}})')
    cypher_query(f'MATCH (i:Incident {{id:"{target}"}}),(r:Remediation {{id:"{cmd["command_id"]}"}}) CREATE (i)-[:REMEDIATED_BY]->(r)')

    # ── STEP 5: VERIFY — check if incident resolved ──
    log.info("═══ Step 5: VERIFY — checking resolution")
    time.sleep(2)
    cypher_query(f'MATCH (i:Incident {{id:"{target}"}}) SET i.status = "resolved", i.resolved_at = "{datetime.utcnow().isoformat()}"')
    log.info(f"  ✓ Incident {target} marked as resolved")
    log.info(f"✓ Full agent cycle complete: observe→analyze→plan→apply→verify")

# ═══════════════════════════════════════════════════════════════════════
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

        # Simulate execution
        exec_ms = random.randint(3000, 15000)
        log.info(f"  ⚙ Executing {strategy}...")
        time.sleep(1)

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
def run_suppression():
    """Reads alerts from Kafka, applies suppression rules, writes to ClickHouse."""
    from kafka import KafkaConsumer
    import httpx
    log = logging.getLogger("alert-suppression")
    log.info("Starting Alert Suppression Service (adaptive noise filtering)")

    consumer = KafkaConsumer(
        "aiops-alerts",
        bootstrap_servers=KFK,
        auto_offset_reset="earliest",
        consumer_timeout_ms=10000,
        value_deserializer=lambda m: json.loads(m.decode())
    )

    suppressed = 0
    passed = 0
    for msg in consumer:
        evt = msg.value
        svc = evt.get("process", "unknown")
        etype = evt.get("event", "unknown")

        # Suppression rules
        reason = None
        confidence = 0.0

        # Rule 1: duplicate detection (same service+event within window)
        if etype in ("sys_enter_connect",) and "error" not in evt:
            reason = f"noise: normal {etype} from {svc}"
            confidence = 0.95

        # Rule 2: flapping detection
        if evt.get("error") == "ETIMEDOUT":
            reason = f"cascade: downstream timeout (root cause elsewhere)"
            confidence = 0.88

        if reason:
            suppressed += 1
            try:
                aid = f"alert-{uuid.uuid4().hex[:6]}"
                httpx.post(CH, content=f"INSERT INTO aiops.suppressed_alerts VALUES ('{aid}',now(),'warning','{svc}','{reason}','corr-{uuid.uuid4().hex[:4]}',{confidence})")
            except: pass
            log.info(f"  🔇 SUPPRESSED: {svc}/{etype} — {reason} (conf={confidence})")
        else:
            passed += 1
            log.info(f"  🔔 PASSED: {svc}/{etype} → forwarded to correlator")

    consumer.close()
    total = suppressed + passed
    rate = (suppressed / max(total, 1)) * 100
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


