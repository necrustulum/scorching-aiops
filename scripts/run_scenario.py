#!/usr/bin/env python3
import argparse
import subprocess
import time
import datetime as dt
import os
import sys
import yaml
import requests

CLICKHOUSE_URL = os.getenv("CLICKHOUSE_HTTP_URL", "http://clickhouse.platform-clickhouse.svc.cluster.local:8123")
CLICKHOUSE_USER = os.getenv("CLICKHOUSE_USER", "default")
CLICKHOUSE_PASSWORD = os.getenv("CLICKHOUSE_PASSWORD", "")

def ch_query(sql):
    resp = requests.post(
        CLICKHOUSE_URL,
        params={"query": sql},
        auth=(CLICKHOUSE_USER, CLICKHOUSE_PASSWORD) if CLICKHOUSE_PASSWORD else None,
        timeout=10,
    )
    resp.raise_for_status()
    text = resp.text.strip()
    if not text:
        return []
    rows = [line.split("\t") for line in text.splitlines()]
    return rows

def ch_execute(sql):
    resp = requests.post(
        CLICKHOUSE_URL,
        params={"query": sql},
        auth=(CLICKHOUSE_USER, CLICKHOUSE_PASSWORD) if CLICKHOUSE_PASSWORD else None,
        timeout=10,
    )
    resp.raise_for_status()

def run_load_curl(url, concurrency, duration_seconds):
    cmd = f"""
    end=$((SECONDS+{duration_seconds}))
    while [ $SECONDS -lt $end ]; do
      for i in $(seq 1 {concurrency}); do
        curl -s -o /dev/null "{url}" &
      done
      wait
    done
    """
    return subprocess.Popen(["bash", "-c", cmd])

def inject_fault_delete_pod(namespace, label_selector):
    print(f"[fault] deleting one pod in ns={namespace}, selector={label_selector}")
    # Берём первый под по селектору и удаляем
    get_cmd = [
        "kubectl", "get", "pods",
        "-n", namespace,
        "-l", label_selector,
        "-o", "jsonpath={.items[0].metadata.name}",
    ]
    pod_name = subprocess.check_output(get_cmd, text=True).strip()
    if not pod_name:
        print("[fault] no pod found for selector, aborting fault", file=sys.stderr)
        return
    del_cmd = ["kubectl", "delete", "pod", pod_name, "-n", namespace, "--grace-period=0", "--force"]
    subprocess.check_call(del_cmd)
    print(f"[fault] pod {pod_name} deleted")

def wait_for_incident(namespace, started_at_utc, timeout_seconds=900, poll_interval=5):
    """
    Ждём первый инцидент по tenant/namespace в otel.incidents,
    потом ждём, пока он станет resolved.
    Опирамся на уже существующую схему таблицы инцидентов.
    """
    started_ts = started_at_utc.strftime("%Y-%m-%d %H:%M:%S")

    deadline = time.time() + timeout_seconds
    incident_id = None
    detected_at = None
    remediated_at = None
    success = 0
    playbook = ""
    print("[wait] polling ClickHouse for incidents...")

    while time.time() < deadline:
        # Подстрой под реальную схему, если нужно (id/status/...).
        sql = f"""
        SELECT id, timestamp, resolvedat, status, remediationsuccess, remediationplaybook
        FROM otel.incidents
        WHERE timestamp >= parseDateTimeBestEffort('{started_ts}')
          AND (tenant = '{namespace}' OR namespace = '{namespace}')
        ORDER BY timestamp ASC
        LIMIT 1
        FORMAT TabSeparated
        """
        rows = ch_query(sql)
        if rows:
            row = rows[0]
            incident_id = row[0]
            detected_at = row[1]
            resolved_at = row[2]
            status = row[3]
            rem_success = row[4] if len(row) > 4 else "0"
            rem_playbook = row[5] if len(row) > 5 else ""

            if resolved_at and resolved_at != "0000-00-00 00:00:00":
                remediated_at = resolved_at
                success = 1 if rem_success in ("1", "true", "True") else 0
                playbook = rem_playbook
                break

        time.sleep(poll_interval)

    return incident_id, detected_at, remediated_at, success, playbook

def insert_evaluation_run(scenario_id, iteration, started_at, detected_at, remediated_at, success, playbook, mode):
    def to_dt(s):
        if not s:
            return None
        return dt.datetime.fromisoformat(s.replace(" ", "T"))

    started = started_at
    detected = to_dt(detected_at)
    remediated = to_dt(remediated_at)

    mttr = None
    detection_delay = None
    if remediated:
        mttr = (remediated - started).total_seconds() / 60.0
    if detected:
        detection_delay = (detected - started).total_seconds()

    mttr = mttr or 0.0
    detection_delay = detection_delay or 0.0

    sql = f"""
    INSERT INTO otel.evaluation_runs
    (scenario_id, iteration, started_at, detected_at, remediated_at,
     success, playbook, mode, incident_id, mttr_minutes, detection_delay_seconds)
    VALUES
    ('{scenario_id}', {iteration},
     toDateTime('{started.isoformat()}'),
     {f"toDateTime('{detected.isoformat()}')" if detected else "NULL"},
     {f"toDateTime('{remediated.isoformat()}')" if remediated else "NULL"},
     {success},
     '{playbook}', '{mode}', '{incident_id or ""}',
     {mttr}, {detection_delay})
    """
    ch_execute(sql)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--scenario", required=True, help="Путь к YAML сценарию (scenarios/...)")
    parser.add_argument("--iterations", type=int, default=1)
    parser.add_argument("--mode", default=os.getenv("AIOPS_MODE", "semi-auto"))
    args = parser.parse_args()

    with open(args.scenario, "r", encoding="utf-8") as f:
        scenario = yaml.safe_load(f)

    scenario_id = scenario["id"]
    ns = scenario["namespace"]
    url = scenario["service_url"]
    load_cfg = scenario.get("load", {})
    fault_cfg = scenario.get("fault", {})

    for it in range(1, args.iterations + 1):
        print(f"=== Scenario {scenario_id}, iteration {it} ===")
        conc = int(load_cfg.get("concurrency", 5))
        dur = int(load_cfg.get("duration_seconds", 60))

        started_at = dt.datetime.utcnow()
        print(f"[run] started_at (UTC): {started_at.isoformat()}")

        # Нагрузка
        load_proc = run_load_curl(url, conc, dur)

        # Ждём задержку и инжектим fault
        delay = int(fault_cfg.get("delay_seconds", 10))
        time.sleep(delay)

        if fault_cfg.get("type") == "delete_pod":
            inject_fault_delete_pod(ns, fault_cfg.get("pod_label_selector", "app=" + scenario["deployment"]))
        else:
            print(f"[fault] unsupported fault type {fault_cfg.get('type')}, пропускаем")

        # Ждём завершения нагрузки
        load_proc.wait()

        # Ждём инцидент в ClickHouse
        incident_id, detected_at, remediated_at, success, playbook = wait_for_incident(ns, started_at)

        print(f"[result] incident_id={incident_id}, detected_at={detected_at}, remediated_at={remediated_at}, "
              f"success={success}, playbook={playbook}")

        insert_evaluation_run(
            scenario_id, it, started_at, detected_at, remediated_at, success, playbook, args.mode
        )

if __name__ == "__main__":
    main()
