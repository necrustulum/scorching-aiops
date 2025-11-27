# services/aiops-orchestrator/flow.py
from __future__ import annotations

from typing import TypedDict, Literal, Any, Dict, List, Optional
import os
import httpx
from datetime import datetime
import json

from langgraph.graph import StateGraph, END  # LangGraph: stateful workflow engine
from devinfra_chain import run_devinfra_plan_chain  # LangChain DevInfra planner

# URLs твоей платформы и тулов
BACKEND_URL = os.getenv("AIOPS_BACKEND_URL", "http://webui-backend.platform-webui.svc:8000")
K8SGPT_URL = os.getenv("K8SGPT_URL", "http://k8sgpt.kube-system.svc:8080")
LLM_MODEL = os.getenv("LLM_MODEL_NAME", "Qwen/Qwen2.5-Coder-3B-Instruct")
USE_LANGCHAIN_DEVINFRA = os.getenv("USE_LANGCHAIN_DEVINFRA", "true").lower() == "true"


class AuditEntry(TypedDict):
    step: str
    status: Literal["ok", "error"]
    details: str
    ts: str


class IncidentState(TypedDict, total=False):
    # ключ инцидента в Neo4j / webui-backend
    incident_id: str

    # наблюдения
    rca_graph: Dict[str, Any]
    k8s_diagnosis: List[Dict[str, Any]]

    # план/действия
    devinfra_plan: Dict[str, Any]
    devinfra_apply_result: Dict[str, Any]

    # контроль цикла
    attempt: int
    max_attempts: int
    status: Literal["new", "observed", "analyzed", "planned", "applied", "failed"]
    error: Optional[str]

    # аудит шагов
    audit: List[AuditEntry]


def _now_iso() -> str:
    return datetime.utcnow().isoformat() + "Z"


def append_audit(
    state: IncidentState,
    step: str,
    status: Literal["ok", "error"],
    details: str,
) -> IncidentState:
    new_state = dict(state)
    entries = list(new_state.get("audit", []))
    entries.append(
        AuditEntry(
            step=step,
            status=status,
            details=details[:1000],
            ts=_now_iso(),
        )
    )
    new_state["audit"] = entries
    return new_state


async def _get_json(client: httpx.AsyncClient, url: str, **kwargs) -> Any:
    timeout = kwargs.pop("timeout", 30.0)
    resp = await client.get(url, timeout=timeout, **kwargs)
    resp.raise_for_status()
    return resp.json()


async def _post_json(
    client: httpx.AsyncClient,
    url: str,
    json: Any,
    timeout: float = 60.0,
) -> Any:
    resp = await client.post(url, json=json, timeout=timeout)
    resp.raise_for_status()
    return resp.json()


# 1. Observe: тянем RCA‑граф из webui-backend (Neo4j)
async def observe_incident(state: IncidentState) -> IncidentState:
    incident_id = state["incident_id"]
    try:
        async with httpx.AsyncClient() as client:
            rca = await _get_json(client, f"{BACKEND_URL}/api/incidents/{incident_id}/rca")
        new_state = dict(state)
        new_state["rca_graph"] = rca
        new_state["status"] = "observed"
        new_state = append_audit(new_state, "observe", "ok", "Loaded RCA graph from backend")
        return new_state
    except Exception as e:
        new_state = dict(state)
        new_state["status"] = "failed"
        new_state["error"] = f"observe_incident: {e}"
        return append_audit(new_state, "observe", "error", str(e))


# 2. Analyze: зовём K8sGPT для диагностики (OOM, CrashLoop, сетевые проблемы)
async def analyze_with_k8sgpt(state: IncidentState) -> IncidentState:
    if state.get("status") == "failed":
        return state

    incident_id = state["incident_id"]
    ns = state.get("rca_graph", {}).get("rca", {}).get("namespace", "default")
    payload = {
        "namespace": ns,
        "output": "json",
        "filters": ["pods", "events"],
        "explain": True,
        "maxResults": 20,
    }
    try:
        async with httpx.AsyncClient() as client:
            diag = await _post_json(
                client,
                f"{K8SGPT_URL}/api/v1/scan",
                json=payload,
                timeout=90.0,
            )
        new_state = dict(state)
        new_state["k8s_diagnosis"] = diag.get("results", diag)
        new_state["status"] = "analyzed"
        msg = f"K8sGPT OK for ns={ns}, incident={incident_id}"
        return append_audit(new_state, "analyze", "ok", msg)
    except Exception as e:
        new_state = dict(state)
        new_state["status"] = "failed"
        new_state["error"] = f"analyze_with_k8sgpt: {e}"
        return append_audit(new_state, "analyze", "error", str(e))


# 3. Plan: просим DevInfra (агент) сгенерировать безопасный план remediation
async def plan_devinfra(state: IncidentState) -> IncidentState:
    if state.get("status") == "failed":
        return state

    incident_id = state["incident_id"]

    # 1) Если включён флаг — используем LangChain-цепочку (LLM‑планер)
    if USE_LANGCHAIN_DEVINFRA:
        try:
            rca_graph = state.get("rca_graph", {})
            k8s_diag = state.get("k8s_diagnosis", [])
            incident_desc = json.dumps(rca_graph.get("rca", {}), ensure_ascii=False)

            plan = await run_devinfra_plan_chain(
                incident_description=incident_desc,
                k8s_diagnosis=k8s_diag,
                rca_graph=rca_graph,
            )
            new_state = dict(state)
            new_state["devinfra_plan"] = plan
            new_state["status"] = "planned"
            return append_audit(
                new_state,
                "plan",
                "ok",
                "DevInfra plan generated via LangChain",
            )
        except Exception as e:
            # логируем и переходим на REST‑fallback
            new_state = append_audit(
                dict(state),
                "plan",
                "error",
                f"LangChain plan failed: {e}",
            )
            new_state["error"] = f"plan_devinfra_chain: {e}"
            state = new_state

    # 2) Fallback — REST-вызов DevInfra backend’а
    body = {
        "model": LLM_MODEL,
        "dryrun": True,
    }
    try:
        async with httpx.AsyncClient() as client:
            plan = await _post_json(
                client,
                f"{BACKEND_URL}/api/incidents/{incident_id}/devinfra-plan",
                json=body,
                timeout=120.0,
            )
        new_state = dict(state)
        new_state["devinfra_plan"] = plan
        new_state["status"] = "planned"
        return append_audit(new_state, "plan", "ok", "DevInfra plan generated via backend")
    except Exception as e:
        new_state = dict(state)
        new_state["status"] = "failed"
        new_state["error"] = f"plan_devinfra: {e}"
        return append_audit(new_state, "plan", "error", str(e))


# 4. Act: применяем план через DevInfra (dry-run или реальный apply)
async def apply_devinfra(state: IncidentState, dryrun_only: bool = False) -> IncidentState:
    if state.get("status") == "failed":
        return state

    incident_id = state["incident_id"]
    body = {
        "model": LLM_MODEL,
        "dryrun": dryrun_only,
    }
    try:
        async with httpx.AsyncClient() as client:
            result = await _post_json(
                client,
                f"{BACKEND_URL}/api/incidents/{incident_id}/devinfra-apply",
                json=body,
                timeout=300.0,
            )
        new_state = dict(state)
        new_state["devinfra_apply_result"] = result
        new_state["status"] = "applied"
        msg = "DevInfra dry-run" if dryrun_only else "DevInfra apply executed"
        return append_audit(new_state, "apply", "ok", msg)
    except Exception as e:
        new_state = dict(state)
        new_state["status"] = "failed"
        new_state["error"] = f"apply_devinfra: {e}"
        return append_audit(new_state, "apply", "error", str(e))


async def apply_node(state: IncidentState, dryrun_only: bool) -> IncidentState:
    # Узел графа должен возвращать именно dict‑состояние, а не корутину. [web:169][web:171]
    return await apply_devinfra(state, dryrun_only=dryrun_only)


# 5. Verify: проверяем статус инцидента в Neo4j через backend
async def verify_incident(state: IncidentState) -> IncidentState:
    incident_id = state["incident_id"]
    # Читаем текущую попытку. Если нет - считаем 1.
    attempt = state.get("attempt", 1)

    try:
        async with httpx.AsyncClient() as client:
            inc = await _get_json(client, f"{BACKEND_URL}/api/incidents/{incident_id}")
        status = inc.get("status", "unknown")

        new_state = dict(state)

        # 1. УСПЕХ: Инцидент решен
        if status == "resolved":
            new_state["status"] = "applied"
            new_state["error"] = None
            # Не меняем attempt, просто фиксируем успех
            return append_audit(
                new_state,
                "verify",
                "ok",
                f"Incident {incident_id} resolved",
            )

        # 2. НЕУДАЧА: Инцидент не решен.
        # ВАЖНО: Инкрементируем попытку ЗДЕСЬ, так как это УЗЕЛ.
        # Это изменение сохранится в state для следующего шага (роутера).
        new_attempt = attempt + 1
        new_state["status"] = "failed"
        new_state["error"] = f"verify_incident: status={status}"
        new_state["attempt"] = new_attempt

        return append_audit(
            new_state,
            "verify",
            "error",
            f"Status after remediation: {status}. Increasing attempt to {new_attempt}",
        )

    except Exception as e:
        # Ошибка проверки - тоже считаем за попытку
        new_state = dict(state)
        new_attempt = attempt + 1
        new_state["status"] = "failed"
        new_state["error"] = f"verify_incident: {e}"
        new_state["attempt"] = new_attempt
        return append_audit(new_state, "verify", "error", str(e))


# Router после verify: Чистая функция, только логика переходов
def route_after_verify(state: IncidentState) -> str:
    """
    Определяет следующий шаг на основе state.
    НЕ изменяет state (любые изменения здесь будут потеряны).
    """
    # Читаем уже обновленный в verify_incident attempt
    attempt = state.get("attempt", 1)
    max_attempts = state.get("max_attempts", 2)

    # 1. Успешный выход
    if state.get("status") == "applied" and not state.get("error"):
        return "end_ok"

    # 2. Лимит попыток исчерпан -> Выход с ошибкой
    # Обрати внимание: verify_incident уже увеличил attempt,
    # поэтому если мы только что сделали 2-ю попытку из 2, attempt уже стал 3.
    # Логика: если после инкремента attempt > max_attempts, значит мы сделали последнюю разрешенную.
    if attempt > max_attempts:
        return "end_fail"

    # 3. Повтор цикла (возврат на анализ)
    return "analyze"


async def noop(state: IncidentState) -> IncidentState:
    return state


def build_incident_graph(dryrun_only: bool = True):
    """
    Возвращает скомпилированный LangGraph workflow:
    Observe -> Analyze -> Plan -> Apply -> Verify -> (loop / end).
    dryrun_only=True означает, что DevInfra работает только в режиме dry-run.
    Согласно документации LangGraph, каждый узел должен возвращать dict‑состояние. [web:169][web:171]
    """
    graph = StateGraph(IncidentState)

    graph.add_node("observe", observe_incident)
    graph.add_node("analyze", analyze_with_k8sgpt)
    graph.add_node("plan", plan_devinfra)

    # ВАЖНО: узел должен быть async‑функцией, а не lambda, возвращающей корутину. [web:169][web:171]
    async def apply_wrapper(state: IncidentState) -> IncidentState:
        return await apply_node(state, dryrun_only=dryrun_only)

    graph.add_node("apply", apply_wrapper)
    graph.add_node("verify", verify_incident)
    graph.add_node("end_ok", noop)
    graph.add_node("end_fail", noop)

    graph.set_entry_point("observe")
    graph.add_edge("observe", "analyze")
    graph.add_edge("analyze", "plan")
    graph.add_edge("plan", "apply")
    graph.add_edge("apply", "verify")

    graph.add_conditional_edges(
        "verify",
        route_after_verify,
        {
            "analyze": "analyze",
            "end_ok": "end_ok",
            "end_fail": "end_fail",
        },
    )

    graph.add_edge("end_ok", END)
    graph.add_edge("end_fail", END)

    return graph.compile()
