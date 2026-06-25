"""
Tetragon eBPF Consumer — читает РЕАЛЬНЫЕ события от Cilium Tetragon DaemonSet
и форвардит в Kafka для AIOps пайплайна.

Архитектура (production):
  Tetragon DaemonSet (kube-system)
    └── export-stdout sidecar → JSON logs
         └── kubectl logs -f ... | этот consumer
              └── Kafka (aiops-ebpf-events, aiops-alerts)

Tetragon v1.7 JSON event format:
  {
    "process_exec": {"process": {"binary":"/bin/sh", "arguments":"...",
                                  "pod": {"namespace":"demo", "name":"payment-service-xxx"},
                                  "node_name": "k3d-aiops-agent-0"}},
    "time": "2026-06-24T...",
    "node_name": "..."
  }
  {
    "process_kprobe": {"process": {...}, "function_name": "tcp_connect",
                        "args": [{"sock_arg": {"daddr":"10.0.0.1","dport":5432}}]},
    "time": "..."
  }

TracingPolicies применяются через manifests/tetragon-policies.yaml:
  - sys_execve (process execution)
  - tcp_connect / tcp_close (network syscalls)
  - OOM killer hook (memory pressure events)

Запуск:
  KAFKA_BOOTSTRAP=kafka:9092 python3 tetragon_consumer.py [--duration 60] [--namespace demo]

Production: запускается как отдельный контейнер/процесс рядом с k3d.
Demo-mode (без Tetragon): --simulate для fallback на synthetic events.
"""
import argparse
import json
import logging
import os
import subprocess
import sys
import time
import uuid
from datetime import datetime, UTC

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(name)s] %(message)s"
)
log = logging.getLogger("tetragon-consumer")

KAFKA_BOOTSTRAP = os.getenv("KAFKA_BOOTSTRAP", "localhost:9092")
EBPF_TOPIC     = "aiops-ebpf-events"
ALERT_TOPIC    = "aiops-alerts"
NAMESPACE      = os.getenv("TETRAGON_NAMESPACE", "demo")   # namespace to monitor
K8S_NAMESPACE  = "kube-system"                              # where tetragon runs


# ── Kafka Producer ────────────────────────────────────────────────────────
def get_producer():
    from kafka import KafkaProducer
    return KafkaProducer(
        bootstrap_servers=KAFKA_BOOTSTRAP,
        value_serializer=lambda v: json.dumps(v).encode(),
        acks="all",           # wait for all replicas (production durability)
        retries=3,
        retry_backoff_ms=500,
    )


# ── Tetragon Event Normalizer ─────────────────────────────────────────────
def normalize_tetragon_event(raw: dict) -> dict | None:
    """
    Конвертирует Tetragon JSON event в формат AIOps pipeline.

    Поддерживаемые типы событий:
    - process_exec  → sys_enter_execve (process execution monitoring)
    - process_kprobe → depends on function_name:
        - tcp_connect / __sys_connect → sys_enter_connect (network events)
        - oom_kill_process → OOM_KILL (memory pressure)
    - process_exit  → process lifecycle (low priority)

    Обогащение Kubernetes metadata: pod.name, namespace, node_name.
    """
    now = datetime.now(UTC).isoformat() + "Z"
    node = raw.get("node_name", "unknown-node")

    # ── process_exec ─────────────────────────────────────────────────
    if "process_exec" in raw:
        pe = raw["process_exec"]
        proc = pe.get("process", {})
        pod = proc.get("pod", {})
        ns = pod.get("namespace", "")
        pod_name = pod.get("name", "")
        if ns != NAMESPACE:
            return None   # фильтруем события из других namespace

        binary = proc.get("binary", "")
        args   = proc.get("arguments", "")
        service = _pod_to_service(pod_name)

        event = {
            "source":     "tetragon-ebpf",
            "timestamp":  raw.get("time", now),
            "node":       node,
            "namespace":  ns,
            "pod":        pod_name,
            "process":    service,
            "event":      "sys_enter_execve",
            "binary":     binary,
            "arguments":  args[:200],
            "pid":        proc.get("pid", 0),
            "parent_pid": proc.get("parent_pid", 0),
        }
        return {"topic": EBPF_TOPIC, "event": event}

    # ── process_kprobe ───────────────────────────────────────────────
    if "process_kprobe" in raw:
        pk = raw["process_kprobe"]
        proc = pk.get("process", {})
        pod = proc.get("pod", {})
        ns = pod.get("namespace", "")
        pod_name = pod.get("name", "")
        fn = pk.get("function_name", "")
        if ns != NAMESPACE:
            return None

        service = _pod_to_service(pod_name)
        args_list = pk.get("args", [])

        # OOM killer kprobe
        if "oom_kill" in fn or "out_of_memory" in fn:
            # OOM event args: {int_arg: signal}, memory stats in action
            action = pk.get("action", "")
            mem_mb  = _extract_oom_memory(args_list, action)
            alert = {
                "source":     "tetragon-ebpf",
                "timestamp":  raw.get("time", now),
                "node":       node,
                "namespace":  ns,
                "pod":        pod_name,
                "process":    service,
                "event":      "OOM_KILL",
                "signal":     9,
                "memory_mb":  mem_mb.get("used", 512),
                "limit_mb":   mem_mb.get("limit", 512),
            }
            log.warning(f"OOM KILL detected: {service} ({mem_mb})")
            return {"topic": ALERT_TOPIC, "event": alert}

        # TCP connect kprobe
        if "connect" in fn or "tcp_connect" in fn:
            sock = _extract_sock_addr(args_list)
            error = _infer_network_error(sock, args_list)
            event = {
                "source":    "tetragon-ebpf",
                "timestamp": raw.get("time", now),
                "node":      node,
                "namespace": ns,
                "pod":       pod_name,
                "process":   service,
                "event":     "sys_enter_connect",
                "dest":      f"{sock.get('daddr','?')}:{sock.get('dport',0)}",
                "latency_ms": sock.get("latency_ms", 0),
            }
            if error:
                event["error"] = error
                # Сетевые ошибки → alert topic
                alert_event = dict(event, event="sys_enter_connect")
                log.info(f"Network error alert: {service} → {error}")
                return {"topic": ALERT_TOPIC, "event": alert_event}
            return {"topic": EBPF_TOPIC, "event": event}

        # Generic kprobe → eBPF events topic
        event = {
            "source":    "tetragon-ebpf",
            "timestamp": raw.get("time", now),
            "node":      node,
            "namespace": ns,
            "pod":       pod_name,
            "process":   service,
            "event":     f"sys_enter_{fn.lstrip('_')}",
            "function":  fn,
        }
        return {"topic": EBPF_TOPIC, "event": event}

    return None


def _pod_to_service(pod_name: str) -> str:
    """pod/payment-service-abc123 → payment-service"""
    if not pod_name:
        return "unknown"
    parts = pod_name.rsplit("-", 2)
    return parts[0] if len(parts) >= 3 else pod_name


def _extract_sock_addr(args: list) -> dict:
    for a in args:
        if "sock_arg" in a:
            s = a["sock_arg"]
            return {
                "daddr": s.get("daddr", ""),
                "dport": s.get("dport", 0),
                "latency_ms": 0,
            }
    return {}


def _extract_oom_memory(args: list, action: str) -> dict:
    """Извлекаем memory stats из OOM kprobe аргументов."""
    # Tetragon OOM args обычно содержат task_struct pointer
    # и oom_score. Fallback на разумные значения для AIOps.
    result = {"used": 512, "limit": 512}
    for a in args:
        if "int_arg" in a:
            # oom_score_adj часто первый int arg
            pass
        if "uint64_arg" in a:
            val = a["uint64_arg"]
            if 100 < val < 100000:  # reasonable memory MB range
                result["used"] = val
    return result


def _infer_network_error(sock: dict, args: list) -> str | None:
    """Определяем тип сетевой ошибки по returnCode или latency."""
    for a in args:
        if "int_arg" in a:
            rc = a["int_arg"]
            if rc == -111:  return "ECONNREFUSED"
            if rc == -110:  return "ETIMEDOUT"
            if rc == -101:  return "ENETUNREACH"
            if rc == -113:  return "EHOSTUNREACH"
            if rc < 0:      return f"ERRNO_{abs(rc)}"
    return None


# ── Real Tetragon Stream (via kubectl logs) ───────────────────────────────
def stream_tetragon_events(duration: int, producer) -> int:
    """
    Читаем РЕАЛЬНЫЕ события Tetragon через kubectl logs.

    Tetragon записывает события через export-stdout sidecar контейнер.
    Каждая строка — отдельный JSON объект.

    Команда: kubectl logs -n kube-system -l app.kubernetes.io/name=tetragon
                         -c export-stdout --follow --since=0s

    Возвращает количество обработанных событий.
    """
    log.info("Starting REAL Tetragon eBPF consumer (kubectl logs stream)")
    log.info(f"Monitoring namespace: {NAMESPACE}")
    log.info(f"Duration: {duration}s")

    # Сначала проверяем что Tetragon запущен
    check = subprocess.run(
        ["kubectl", "get", "ds", "tetragon", "-n", K8S_NAMESPACE,
         "--no-headers", "-o", "custom-columns=READY:.status.numberReady"],
        capture_output=True, text=True, timeout=10
    )
    if check.returncode != 0 or not check.stdout.strip():
        log.error("Tetragon DaemonSet not found in kube-system!")
        log.error("Install with: helm install tetragon cilium/tetragon -n kube-system")
        log.error(f"kubectl output: {check.stderr[:200]}")
        return 0

    ready_count = check.stdout.strip()
    log.info(f"Tetragon DaemonSet ready nodes: {ready_count}")

    cmd = [
        "kubectl", "logs",
        "-n", K8S_NAMESPACE,
        "-l", "app.kubernetes.io/name=tetragon",
        "-c", "export-stdout",
        "--follow",
        "--since", "1s",  # только новые события
        "--timestamps=false",
    ]

    processed = 0
    start = time.time()

    try:
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1,
        )
        log.info("kubectl logs stream started")

        while time.time() - start < duration:
            line = proc.stdout.readline()
            if not line:
                if proc.poll() is not None:
                    log.warning("kubectl process ended unexpectedly")
                    break
                time.sleep(0.1)
                continue

            line = line.strip()
            if not line:
                continue

            try:
                raw = json.loads(line)
            except json.JSONDecodeError:
                continue

            result = normalize_tetragon_event(raw)
            if not result:
                continue

            topic = result["topic"]
            event = result["event"]

            producer.send(topic, event)
            processed += 1

            svc = event.get("process", "?")
            evt = event.get("event", "?")
            err = event.get("error", "")
            log.info(f"  → {topic}: {svc}/{evt}{' ERR=' + err if err else ''}")

        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()

    except FileNotFoundError:
        log.error("kubectl not found in PATH")
    except Exception as e:
        log.error(f"Stream error: {e}")

    producer.flush()
    log.info(f"Processed {processed} Tetragon events in {time.time()-start:.1f}s")
    return processed


# ── Synthetic fallback (demo mode) ────────────────────────────────────────
def stream_synthetic_events(duration: int, producer) -> int:
    """
    Синтетические события для demo/тестирования без реального Tetragon.
    Генерирует те же JSON форматы что и нормализатор выдаёт из реальных событий.
    Используется когда Tetragon не установлен (k3d без Helm).
    """
    log.warning("DEMO MODE: generating synthetic eBPF events (no real Tetragon)")
    log.warning("For production: helm install tetragon cilium/tetragon -n kube-system")

    import random

    services = ["payment-service", "api-gateway", "order-service", "ml-pipeline"]
    now = lambda: datetime.now(UTC).isoformat() + "Z"
    node = "k3d-aiops-agent-0"

    events = [
        # Normal process events
        {"source":"tetragon-ebpf","timestamp":now(),"node":node,
         "namespace":NAMESPACE,"pod":"payment-service-4a63d5","process":"payment-service",
         "event":"sys_enter_execve","binary":"/app/payment_svc","arguments":"--port 8080"},
        {"source":"tetragon-ebpf","timestamp":now(),"node":node,
         "namespace":NAMESPACE,"pod":"api-gateway-4c8c99","process":"api-gateway",
         "event":"sys_enter_connect","dest":"payment-service:50051","latency_ms":1200},
        # Anomalies
        {"source":"tetragon-ebpf","timestamp":now(),"node":node,
         "namespace":NAMESPACE,"pod":"payment-service-4a63d5","process":"payment-service",
         "event":"OOM_KILL","signal":9,"memory_mb":512,"limit_mb":512},
        {"source":"tetragon-ebpf","timestamp":now(),"node":node,
         "namespace":NAMESPACE,"pod":"api-gateway-4c8c99","process":"api-gateway",
         "event":"sys_enter_connect","dest":"payment-service:50051",
         "latency_ms":5000,"error":"ETIMEDOUT"},
        {"source":"tetragon-ebpf","timestamp":now(),"node":node,
         "namespace":NAMESPACE,"pod":"order-service-b9cc53","process":"order-service",
         "event":"sys_enter_connect","dest":"payment-service:50051",
         "latency_ms":3000,"error":"ECONNREFUSED"},
        # More normal
        {"source":"tetragon-ebpf","timestamp":now(),"node":node,
         "namespace":NAMESPACE,"pod":"ml-pipeline-c4d7e8","process":"ml-pipeline",
         "event":"sys_enter_ioctl","binary":"/usr/bin/nvidia-smi"},
        {"source":"tetragon-ebpf","timestamp":now(),"node":node,
         "namespace":NAMESPACE,"pod":"api-gateway-4c8c99","process":"api-gateway",
         "event":"sys_enter_connect","dest":"order-service:8080","latency_ms":45},
        {"source":"tetragon-ebpf","timestamp":now(),"node":node,
         "namespace":NAMESPACE,"pod":"payment-service-4a63d5","process":"payment-service",
         "event":"sys_enter_write","dest":"/data/txn.log"},
        {"source":"tetragon-ebpf","timestamp":now(),"node":node,
         "namespace":NAMESPACE,"pod":"api-gateway-4c8c99","process":"api-gateway",
         "event":"sys_enter_connect","dest":"payment-service:50051","latency_ms":1500},
    ]

    for ev in events:
        topic = EBPF_TOPIC
        if ev.get("error") or ev.get("event") == "OOM_KILL":
            topic = ALERT_TOPIC
        producer.send(topic, ev)
        svc = ev.get("process", "?")
        evt = ev.get("event", "?")
        err = ev.get("error", "")
        log.info(f"  → {topic}: {svc}/{evt}{' ERROR=' + err if err else ''}")
        time.sleep(0.5)

    producer.flush()
    n = len(events)
    anomalies = sum(1 for e in events if e.get("error") or e.get("event") == "OOM_KILL")
    log.info(f"Generated {n} synthetic eBPF events ({anomalies} anomalies)")
    return n


# ── Tetragon Installation Check ───────────────────────────────────────────
def check_tetragon_installed() -> bool:
    """Проверяем что Tetragon DaemonSet запущен в kube-system."""
    try:
        r = subprocess.run(
            ["kubectl", "get", "ds", "tetragon", "-n", K8S_NAMESPACE,
             "--no-headers", "-o", "custom-columns=NAME:.metadata.name"],
            capture_output=True, text=True, timeout=10
        )
        return r.returncode == 0 and "tetragon" in r.stdout
    except Exception:
        return False


def install_tetragon_hint():
    """Выводим инструкцию по установке Tetragon."""
    print("""
╔══════════════════════════════════════════════════════════════════╗
║  Установка реального Tetragon на k3d                            ║
╠══════════════════════════════════════════════════════════════════╣
║                                                                  ║
║  # 1. Добавь Helm repo                                          ║
║  helm repo add cilium https://helm.cilium.io                    ║
║  helm repo update                                               ║
║                                                                  ║
║  # 2. Установи Tetragon                                         ║
║  helm install tetragon cilium/tetragon \\                        ║
║    -n kube-system \\                                             ║
║    --set tetragon.enableProcessCred=true \\                      ║
║    --set tetragon.enableProcessNs=true \\                        ║
║    --set tetragon.exportRateLimit=200                           ║
║                                                                  ║
║  # 3. Дождись готовности                                        ║
║  kubectl rollout status -n kube-system ds/tetragon -w           ║
║                                                                  ║
║  # 4. Примени TracingPolicies                                   ║
║  kubectl apply -f manifests/tetragon-policies.yaml              ║
║                                                                  ║
║  # 5. Проверь события                                           ║
║  kubectl exec -n kube-system ds/tetragon -c tetragon -- \\      ║
║    tetra getevents --namespace demo -o compact                   ║
╚══════════════════════════════════════════════════════════════════╝
""")


# ── Entry Point ───────────────────────────────────────────────────────────
def main():
    global NAMESPACE
    parser = argparse.ArgumentParser(description="Tetragon eBPF → Kafka consumer")
    parser.add_argument("--duration",  type=int, default=30,    help="Run duration (seconds)")
    parser.add_argument("--namespace", type=str, default=NAMESPACE, help="Kubernetes namespace to monitor")
    parser.add_argument("--simulate",  action="store_true",     help="Use synthetic events (no Tetragon)")
    args = parser.parse_args()

    NAMESPACE = args.namespace

    log.info(f"Tetragon eBPF Consumer starting (namespace={NAMESPACE})")

    producer = get_producer()

    if args.simulate:
        n = stream_synthetic_events(args.duration, producer)
    elif check_tetragon_installed():
        log.info("✓ Tetragon DaemonSet found — using REAL eBPF events")
        n = stream_tetragon_events(args.duration, producer)
    else:
        log.warning("Tetragon not installed — falling back to synthetic events")
        install_tetragon_hint()
        n = stream_synthetic_events(args.duration, producer)

    producer.close()
    log.info(f"Done: {n} events processed")
    return 0 if n > 0 else 1


if __name__ == "__main__":
    sys.exit(main())
