import os
import json
import logging
from typing import List, Dict, Any, Optional

import httpx
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from kubernetes import client as k8s_client, config as k8s_config, utils as k8s_utils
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

app = FastAPI(title="DevInfra Agent", version="1.1.0")


# --- Kubernetes client init ---

def init_k8s_client() -> k8s_client.ApiClient:
    """
    Инициализация Kubernetes клиента:
    - пробуем in-cluster;
    - если нет, используем local kubeconfig.[1]
    """
    try:
        k8s_config.load_incluster_config()
        logger.info("Loaded in-cluster Kubernetes config")
    except Exception:
        k8s_config.load_kube_config()
        logger.info("Loaded local kubeconfig")
    return k8s_client.ApiClient()


K8S_API_CLIENT = init_k8s_client()


def clean_yaml_text(text: str) -> str:
    """
    Убираем markdown fences (```)
    """
    s = text.strip()

    # 1. Сначала пытаемся найти блоки кода
    if "```" in s:
        parts = s.split("```")  # ЗАКРЫТАЯ КАВЫЧКА - была незакрытая
        # Ищем часть с ключевыми словами YAML
        for part in parts:
            if "apiVersion" in part or "kind:" in part:
                s = part.strip()
                break
        else:
            # Если в цикле не нашли (break не сработал), берём просто вторую часть
            if len(parts) >= 3:
                s = parts[1].strip()  # ИСПРАВЛЕНО: parts[1] вместо parts.strip()[1]
            # Если частей меньше 3, оставляем s без изменений
    
    # 2. Теперь чистим от начала YAML (--- или apiVersion)
    lines = s.split("\n")
    start_idx = 0
    for i, line in enumerate(lines):
        stripped = line.strip()
        if stripped.startswith("---") or stripped.startswith("apiVersion:"):
            start_idx = i
            break
            
    return "\n".join(lines[start_idx:])


def apply_k8s_yaml(yaml_text: str, default_namespace: Optional[str] = None) -> List[str]:
    yaml_clean = clean_yaml_text(yaml_text)
    created: List[str] = []

    with tempfile.NamedTemporaryFile("w+", suffix=".yaml", delete=False) as f:
        f.write(yaml_clean)
        f.flush()
        path = f.name

    try:
        kwargs: dict[str, Any] = {"verbose": True}
        if default_namespace is not None:
            kwargs["namespace"] = default_namespace  # тут уже точно str

        objs = k8s_utils.create_from_yaml(
            K8S_API_CLIENT,
            path,
            **kwargs,
        )
        if not isinstance(objs, list):
            objs = [objs]
        ...
    finally:
        try:
            os.unlink(path)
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
    Извлекает JSON-объект из произвольного текста:
    берём подстроку от первой '{' до последней '}'.[5]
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
        # отправляем запрос в Refact / Ollama совместимый endpoint[6]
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
        {
            "type": "function",
            "function": {
                "name": "generate_k8s_yaml",
                "description": "Prepare directory for generated YAML",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "spec": {"type": "string"},
                        "output_dir": {"type": "string"},
                    },
                    "required": ["spec"],
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": "validate_k8s_yaml",
                "description": "Validate manifests via kubectl --dry-run",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "manifest_glob": {"type": "string"},
                    },
                    "required": [],
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": "run_tests",
                "description": "Run tests (pytest, go test, etc.)",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "command": {"type": "string"},
                    },
                    "required": [],
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": "deploy_via_gitops",
                "description": "Commit and push branch for Argo CD sync",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "branch": {"type": "string"},
                        "commit_message": {"type": "string"},
                    },
                    "required": ["branch"],
                },
            },
        },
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

    # ---- фиксим индекс в choices и даём контролируемый fallback ----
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

    # ---- строгий разбор JSON и валидация через Pydantic Plan ----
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
    # 1) сначала строим план (Planner)
    plan = await plan_infra(req)
    tools = devinfra_tools_definitions()

    # 2) Coder + Infra‑Generator
    system_prompt = (
        "You are a multi-role DevOps agent (Coder + Infra-Generator). "
        "You receive a high-level request and a JSON plan. "
        "Use tools to inspect the repo, modify code, and generate Kubernetes manifests. "
        "Prefer small, incremental diffs."
    )
    user_prompt = (
        f"User request:\n{req.description}\n\n"
        f"Plan JSON:\n{plan.json()}\n\n"
        "Follow the plan. Use read_repo, write_repo, generate_k8s_yaml."
    )

    resp_apply = await call_refact(system_prompt, user_prompt, model=req.model, tools=tools)
    logger.info("DevInfra apply tools result: %s", resp_apply)

    # 3) Validator
    system_prompt_validator = (
        "You are a Validator agent. "
        "Ensure that 'validate_k8s_yaml' and 'run_tests' tools are called "
        "for the new changes. If there are validation errors, summarize them."
    )
    user_prompt_validator = (
        "Run validation for the manifests and services affected by the previous step. "
        "Use validate_k8s_yaml and run_tests."
    )
    resp_val = await call_refact(
        system_prompt_validator,
        user_prompt_validator,
        model=req.model,
        tools=tools,
    )
    logger.info("DevInfra validation tools result: %s", resp_val)

    validation_errors: Dict[str, Any] = {}

    # 4) Reviewer / Safety‑agent
    system_prompt_reviewer = (
        "You are a Reviewer/Safety agent. "
        "Conceptually check that no dangerous operations were introduced: "
        "no privileged pods, no hostPath mounts to '/', reasonable resource limits, "
        "and restricted NetworkPolicies. "
        "If you find issues, describe them; otherwise approve."
    )
    user_prompt_reviewer = (
        "Review the recent changes conceptually based on the previous tool calls "
        "and mention any security concerns."
    )
    resp_rev = await call_refact(system_prompt_reviewer, user_prompt_reviewer, model=req.model)
    logger.info("DevInfra review result: %s", resp_rev)

    # DRY RUN: только план/валидация, без применения
    if req.dry_run:
        return ApplyResult(
            branch=plan.branch,
            pr_created=False,
            validation_errors=validation_errors,
            applied_objects=None,
        )

    # 5) Реальное применение в Kubernetes: генерируем YAML и делаем apply
    system_prompt_yaml = (
        "You are a strict Kubernetes YAML generator. "
        "Given a user request and a JSON plan, output ONLY valid multi-document YAML. "
        "Do NOT add explanations, markdown fences, or comments. "
        "Use standard Kubernetes resources: Namespace, Deployment, Service. "
        "Example output format:\n"
        "---\n"
        "apiVersion: v1\n"
        "kind: Namespace\n"
        "metadata:\n"
        "  name: example\n"
        "---\n"
        "apiVersion: apps/v1\n"
        "kind: Deployment\n"
        "...\n"
    )
    user_prompt_yaml = (
        f"User request: {req.description}\n\n"
        f"Plan JSON: {plan.json()}\n\n"
        "Generate ONLY valid Kubernetes YAML that implements this plan. "
        "Output MUST start with '---' and contain apiVersion/kind/metadata for each resource."
    )

    respyaml = await call_refact(system_prompt_yaml, user_prompt_yaml, model=req.model)

    # аккуратно достаём контент из choices[^0].message.content
    try:
        choices = respyaml.get("choices") or []
        if not isinstance(choices, list) or not choices:
            raise ValueError(f"Invalid YAML LLM response: {respyaml}")
        yaml_text = choices[0].get("message", {}).get("content", "")
        if not yaml_text:
            raise ValueError(f"Empty YAML content in LLM response: {respyaml}")
    except Exception as e:
        logger.error(f"Unexpected YAML LLM response structure: {respyaml} - {e}")
        raise HTTPException(status_code=500, detail="Invalid YAML generator response")

    applied_objects: List[str] = []
    try:
        applied_objects = apply_k8s_yaml(yaml_text)
        logger.info("Applied k8s objects %s", applied_objects)
    except Exception as e:
        logger.error(f"Failed to apply Kubernetes YAML {e}")
        raise HTTPException(status_code=500, detail=f"Kubernetes apply failed {e}")

    return ApplyResult(
        branch=plan.branch,
        pr_created=True,
        validation_errors=validation_errors,
        applied_objects=applied_objects,
    )


@app.get("/api/devinfra/health")
async def health() -> Dict[str, str]:
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="0.0.0.0", port=8000)
