# services/aiops-orchestrator/server.py
import os
import asyncio
import logging
from typing import Any, Dict, Set

import httpx
from fastapi import FastAPI, HTTPException, Query
from pydantic import BaseModel

from flow import build_incident_graph, IncidentState
from docs_tool import fetch_doc_snippet, DocsToolError


logger = logging.getLogger(__name__)
logging.basicConfig(level=logging.INFO)

app = FastAPI(
    title="AIOps Orchestrator",
    version="1.2.0",
    description="LangGraph-based agentic orchestrator for incident remediation (headless-enabled)",
)

BACKEND_URL = os.getenv("AIOPS_BACKEND_URL", "http://webui-backend.platform-webui.svc:8000")
HEADLESS_ENABLED = os.getenv("HEADLESS_ENABLED", "true").lower() == "true"
HEADLESS_POLL_INTERVAL = int(os.getenv("HEADLESS_POLL_INTERVAL", "60"))

# Граф по умолчанию (dry-run DevInfra)
_default_graph = build_incident_graph(dryrun_only=True)


class RunRequest(BaseModel):
    incident_id: str
    max_attempts: int = 2


class RunResponse(BaseModel):
    state: Dict[str, Any]


class DocsResponse(BaseModel):
    url: str
    snippet: str


async def _get_json(url: str, timeout: float = 30.0) -> Any:
    async with httpx.AsyncClient() as client:
        resp = await client.get(url, timeout=timeout)
        resp.raise_for_status()
        return resp.json()


async def _send_audit_to_backend(incident_id: str, audit: Any):
    if not audit:
        return
    async with httpx.AsyncClient() as client:
        await client.post(
            f"{BACKEND_URL}/api/aiops/audit",
            json={"incident_id": incident_id, "audit": audit},
            timeout=5.0,
        )


async def run_graph_for_incident(
    incident_id: str,
    max_attempts: int = 2,
    auto_apply: bool = False,
) -> IncidentState:
    graph = _default_graph if not auto_apply else build_incident_graph(dryrun_only=False)
    state: IncidentState = {
        "incident_id": incident_id,
        "attempt": 1,
        "max_attempts": max_attempts,
        "status": "new",
    }
    logger.info("Headless: starting run for incident %s (auto_apply=%s)", incident_id, auto_apply)
    final_state = await graph.ainvoke(state)
    logger.info(
        "Headless: finished incident %s with status=%s error=%s",
        incident_id,
        final_state.get("status"),
        final_state.get("error"),
    )
    try:
        await _send_audit_to_backend(incident_id, final_state.get("audit", []))
    except Exception as e:
        logger.warning("Headless: failed to send audit for %s: %s", incident_id, e)
    return final_state


@app.post("/api/aiops/incidents/run", response_model=RunResponse)
async def run_incident_flow(
    req: RunRequest,
    auto_apply: bool = Query(
        False,
        description="Если true — выполняем реальный apply через DevInfra (НЕ dry-run)",
    ),
):
    """
    Запускает полный цикл Observe → Analyze → Plan → Apply → Verify для одного инцидента.
    В режиме по умолчанию (auto_apply=false) DevInfra работает только в dry-run.
    """
    try:
        final_state = await run_graph_for_incident(
            incident_id=req.incident_id,
            max_attempts=req.max_attempts,
            auto_apply=auto_apply,
        )
        return RunResponse(state=final_state)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e)) from e


@app.get("/api/aiops/docs", response_model=DocsResponse)
async def get_external_doc(
    url: str = Query(..., description="Документация Kubernetes/Prometheus и др."),
):
    """
    HTTP-tool для внешней документации (ограниченный allow-list доменов).
    """
    try:
        snippet = await fetch_doc_snippet(url)
        return DocsResponse(url=url, snippet=snippet)
    except DocsToolError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except httpx.HTTPError as e:
        raise HTTPException(status_code=502, detail=f"Upstream docs error: {e}")


@app.get("/api/health")
async def health():
    return {"status": "ok"}


# ----------------- Headless loop -----------------

_processed_incidents: Set[str] = set()


async def headless_loop():
    """
    Периодически ищем новые критические инциденты и запускаем для них граф без участия человека.
    Использует /api/incidents веб‑бэкенда, который возвращает объект {"incidents": [...]}.
    """
    logger.info(
        "Headless loop started: enabled=%s, interval=%ss",
        HEADLESS_ENABLED,
        HEADLESS_POLL_INTERVAL,
    )
    if not HEADLESS_ENABLED:
        return

    while True:
        try:
            raw = await _get_json(
                f"{BACKEND_URL}/api/incidents?status=active&severity=critical",
                timeout=20.0,
            )

            # Бэкенд возвращает словарь с ключом "incidents". [attached_file:156]
            if isinstance(raw, dict):
                incidents = raw.get("incidents", []) or []
            else:
                incidents = raw or []

            if not isinstance(incidents, list):
                logger.error("Headless: unexpected /api/incidents payload type: %r", type(incidents))
                incidents = []

            for inc in incidents:
                if not isinstance(inc, dict):
                    continue

                incident_id = (
                    inc.get("id")
                    or inc.get("incident_id")
                    or inc.get("incidentid")
                )
                if not incident_id:
                    continue
                if incident_id in _processed_incidents:
                    continue

                _processed_incidents.add(incident_id)
                asyncio.create_task(
                    run_graph_for_incident(
                        incident_id=incident_id,
                        max_attempts=2,
                        auto_apply=False,  # в проде обычно оставляют dry-run
                    )
                )

        except Exception as e:
            logger.error("Headless loop error: %s", e)

        await asyncio.sleep(HEADLESS_POLL_INTERVAL)


@app.on_event("startup")
async def on_startup():
    if HEADLESS_ENABLED:
        asyncio.create_task(headless_loop())
