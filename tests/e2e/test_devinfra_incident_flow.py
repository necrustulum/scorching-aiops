import os
import time
import requests


BASE_URL = os.getenv("AIOPS_WEBAPI_URL", "http://localhost:8000")


def wait_for_incident(timeout: int = 60) -> str:
    """Берём первый доступный инцидент (для демо‑стенда обычно уже есть)."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        r = requests.get(f"{BASE_URL}/api/incidents?limit=1")
        r.raise_for_status()
        data = r.json()
        incidents = data.get("incidents") or []
        if incidents:
            return incidents[0]["id"]
        time.sleep(2)
    raise RuntimeError("No incidents found for DevInfra e2e test")


def test_devinfra_plan_and_apply():
    incident_id = wait_for_incident()

    # 1) генерируем план для инцидента
    r = requests.post(
        f"{BASE_URL}/api/incidents/{incident_id}/devinfra-plan",
        json={"model": None, "dry_run": True},
        timeout=120,
    )
    assert r.status_code == 200, r.text
    plan = r.json()
    assert plan.get("incident_id") == incident_id
    assert "plan" in plan or "raw" in plan

    # 2) dry‑run apply
    r = requests.post(
        f"{BASE_URL}/api/incidents/{incident_id}/devinfra-apply",
        json={"model": None, "dry_run": True},
        timeout=300,
    )
    assert r.status_code == 200, r.text
    apply_dry = r.json()
    assert apply_dry["incident_id"] == incident_id
    # статус может быть validation_passed / validation_failed
    assert "status" in apply_dry

    # 3) реальный apply (можно ограничить демо‑кластером)
    r = requests.post(
        f"{BASE_URL}/api/incidents/{incident_id}/devinfra-apply",
        json={"model": None, "dry_run": False},
        timeout=300,
    )
    assert r.status_code == 200, r.text
    apply_real = r.json()
    assert apply_real["incident_id"] == incident_id
    # ожидаем resolved или failed_change
    assert apply_real["status"] in ("resolved", "failed_change")

    # 4) проверяем, что инцидент обновился
    r = requests.get(f"{BASE_URL}/api/incidents/{incident_id}", timeout=60)
    r.raise_for_status()
    inc = r.json()
    assert "status" in inc
    assert inc["status"] in ("resolved", "failed_change", "remediating")
    # поле remediationsuccess должно быть выставлено после реального apply
    assert "remediationsuccess" in inc
