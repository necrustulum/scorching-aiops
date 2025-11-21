import os
import json
import logging
from typing import List, Dict, Any, Optional

import httpx
from fastapi import FastAPI
from pydantic import BaseModel

from kubernetes import client as k8s_client, config as k8s_config, utils as k8s_utils
import yaml
import tempfile

# --- ENV from k8s (учитываем оба варианта имён) ---
REFACT_API_URL = (
    os.getenv("REFACT_API_URL")
    or os.getenv("REFACTAPIURL")
    or "http://refact-agent.platform-agent-server.svc:8008/v1/chat/completions"
)

REFACT_MODEL = (
    os.getenv("REFACT_MODEL")
    or "qwen2.5-coder:1.5b"  # дефолтная локальная агентская модель через Ollama
)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("devinfra-agent")

app = FastAPI(title="DevInfra Agent", version="1.0.1")


# --- KUBERNETES CLIENT INIT ---

def init_k8s_client() -> k8s_client.ApiClient:
    """
    Инициализация Kubernetes клиента:
    - сначала пробуем in-cluster;
    - если локально - kubeconfig.
    """
    try:
        k8s_config.load_incluster_config()
        logger.info("Loaded in-cluster Kubernetes config")
    except Exception:
        k8s_config.load_kube_config()
        logger.info("Loaded local kubeconfig")
    return k8s_client.ApiClient()


K8S_API_CLIENT = init_k8s_client()


def apply_k8s_yaml(yaml_text: str, default_namespace: Optional[str] = None) -> List[str]:
    """
    Применяет multi-doc YAML в кластер (аналог kubectl apply -f).
    Использует kubernetes.utils.create_from_yaml. [web:185][web:186]
    Возвращает список строк-описаний созданных/обновлённых объектов.
    """
    # Убираем возможные код-блоки ``````
    text = yaml_text.strip()
    if "```
        parts = text.split("```")
        # Берём блок, в котором есть apiVersion/kind
        candidates = [p for p in parts if "apiVersion" in p and "kind" in p]
        if candidates:
            text = candidates[0].strip()
        else:
            text = parts[1].strip()

    # Пишем во временный файл: create_from_yaml ожидает путь к файлу [web:185]
    created: List[str] = []
    with tempfile.NamedTemporaryFile("w+", suffix=".yaml", delete=False) as f:
        f.write(text)
        f.flush()
        file_path = f.name

    try:
        objs = k8s_utils.create_from_yaml(
            K8S_API_CLIENT,
            file_path,
            verbose=True,
            namespace=default_namespace or "default",
        )
        # objs может быть объектом или списком; приводим к списку строк
        if not isinstance(objs, list):
            objs = [objs]
        for o in objs:
            try:
                kind = getattr(o, "kind", "Unknown")
                meta = getattr(o, "metadata", None)
                name = getattr(meta, "name", "unknown") if meta else "unknown"
                created.append(f"{kind}/{name}")
            except Exception:
                created.append(str(o))
    finally:
        try:
            os.unlink(file_path)
        except OSError:
            pass

    return created


# --- DATA MODELS ---

class RequestSpec(BaseModel):
    description: str
    target_branch: str = "feature/ai-generated-service"
    dry_run: bool = True
    model: Optional[str] = None


class PlanStep(BaseModel):
    name: str
    description: str
    type: str  # code | infra | tests | deploy


class Plan(BaseModel):
    steps: List[PlanStep]
    branch: str


class ApplyResult(BaseModel):
    branch: str
    pr_created: bool
    validation_errors: Dict[str, Any] | None = None
    applied_objects: List[str] | None = None


def extract_json(content: str) -> str:
    """
    Извлекает JSON-объект из произвольного текста.
    """
    text = content.strip()
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        return text[start : end + 1]
    return text


def make_payload(system_prompt: str, user_prompt: str, model: Optional[str]) -> Dict[str, Any]:
    return {
        "model": model or REFACT_MODEL,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        "temperature": 0.2,
    }


async def call_refact(
    system_prompt: str,
    user_prompt: str,
    model: Optional[str] = None,
    tools: List[Dict[str, Any]] | None = None,
) -> Dict[str, Any]:
    headers = {}
    api_key = os.getenv("REFACT_API_KEY") or os.getenv("REFACTAPIKEY")
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    payload: Dict[str, Any] = make_payload(system_prompt, user_prompt, model)
    if tools:
        payload["tools"] = tools
        payload["tool_choice"] = "auto"

    try:
        async with httpx.AsyncClient(timeout=120.0) as client:
            resp = await client.post(REFACT_API_URL, headers=headers, json=payload)
    except Exception as e:
        logger.error(f"Refact network error: {e}")
        return {
            "choices": [
                {
                    "message": {
                        "content": json.dumps(
                            {
                                "steps": [
                                    {
                                        "name": "Network Error Fallback",
                                        "description": str(e),
                                        "type": "infra",
                                    }
                                ]
                            }
                        )
                    }
                }
            ]
        }

    if resp.status_code != 200:
        logger.error(f"Refact API error: {resp.status_code} - {resp.text}")
        return {
            "choices": [
                {
                    "message": {
                        "content": json.dumps(
                            {
                                "steps": [
                                    {
                                        "name": "LLM Error Fallback",
                                        "description": resp.text,
                                        "type": "infra",
                                    }
                                ]
                            }
                        )
                    }
                }
            ]
        }

    return resp.json()


def devinfra_tools_definitions() -> List[Dict[str, Any]]:
    """
    Оставляем tools для совместимости с уже написанным MCP-сервером.
    Сейчас для реального apply нам достаточно генерации YAML внутри агента.
    """
    return [
        {
            "type": "function",
            "function": {
                "name": "read_repo",
                "description": "Read files from the monorepo by glob pattern",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "pattern": {"type": "string"},
                        "max_bytes": {"type": "integer"},
                    },
                    "required": ["pattern"],
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": "write_repo",
                "description": "Apply unified diff and commit",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "diff": {"type": "string"},
                        "branch": {"type": "string"},
                        "commit_message": {"type": "string"},
                        "push": {"type": "boolean"},
                    },
                    "required": ["diff"],
                },
            },
        },
        # Остальные tools оставлены без изменений...
    ]


@app.post("/api/devinfra/plan", response_model=Plan)
async def plan_infra(req: RequestSpec) -> Plan:
    system_prompt = (
        "You are a DevOps Planner agent. "
        "Given a high-level user request to build or modify a system, "
        "produce a JSON plan with steps (name, description, type=code|infra|tests|deploy). "
        "Do NOT write code, only plan. Output STRICT JSON without markdown."
    )
    user_prompt = (
        f"User request:\n{req.description}\n\n"
        "Output strictly JSON with fields: steps[].name, steps[].description, steps[].type."
    )

    resp = await call_refact(system_prompt, user_prompt, model=req.model)

    try:
        content = resp["choices"][0]["message"]["content"]
    except Exception as e:
        logger.error(f"Unexpected LLM response structure: {resp}")
        content = json.dumps(
            {
                "steps": [
                    {
                        "name": "Invalid LLM response",
                        "description": str(e),
                        "type": "infra",
                    }
                ]
            }
        )

    try:
        json_str = extract_json(content)
        data = json.loads(json_str)
    except Exception as exc:
        logger.error(f"Planner JSON parse error: {exc}. Content was: {content}")
        data = {
            "steps": [
                {
                    "name": "Fallback Plan",
                    "description": f"Analyze request manually: {req.description}",
                    "type": "infra",
                }
            ]
        }

    steps: List[PlanStep] = []
    for s in data.get("steps", []):
        if isinstance(s, dict) and "name" in s and "description" in s and "type" in s:
            steps.append(PlanStep(**s))

    if not steps:
        steps = [
            PlanStep(
                name="Default Plan",
                description="Default execution plan due to parsing error.",
                type="infra",
            )
        ]

    return Plan(steps=steps, branch=req.target_branch)


@app.post("/api/devinfra/apply", response_model=ApplyResult)
async def apply_plan(req: RequestSpec) -> ApplyResult:
    """
    Реальный apply:
    1) строим план;
    2) просим LLM сгенерировать многодокументный Kubernetes YAML;
    3) применяем YAML в кластер через kubernetes.utils.create_from_yaml. [web:185][web:186]
    """
    plan = await plan_infra(req)

    # 1. Генерим YAML манифесты по плану
    system_prompt = (
        "You are a DevOps Infrastructure agent. "
        "Given a high-level request and a JSON plan, generate Kubernetes manifests "
        "as valid multi-document YAML. "
        "Use only standard Kubernetes resources (Namespace, Deployment, Service, Ingress, HPA). "
        "Do NOT use markdown, do NOT add ```
    )
    user_prompt = (
        f"User request:\n{req.description}\n\n"
        f"Plan JSON:\n{plan.json()}\n\n"
        "Generate Kubernetes YAML manifests that implement this plan. "
        "If the plan mentions a namespace, set metadata.namespace accordingly. "
        "If not, you may use namespace 'default'. "
    )

    resp_yaml = await call_refact(system_prompt, user_prompt, model=req.model)
    yaml_content = resp_yaml["choices"]["message"]["content"]

    applied_objects: List[str] = []

    if not req.dry_run:
        try:
            applied_objects = apply_k8s_yaml(yaml_content)
            logger.info(f"Applied k8s objects: {applied_objects}")
        except Exception as e:
            logger.error(f"Failed to apply Kubernetes YAML: {e}")
            raise

    # Здесь можно было бы вызывать отдельный валидатор / сейфти-агент,
    # но для простоты возвращаем только информацию об apply.
    return ApplyResult(
        branch=plan.branch,
        pr_created=not req.dry_run,
        validation_errors=None,
        applied_objects=applied_objects,
    )


@app.get("/api/devinfra/health")
async def health() -> Dict[str, str]:
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="0.0.0.0", port=8000)
