# services/aiops-orchestrator/devinfra_chain.py
from __future__ import annotations

import os
from typing import Dict, Any, List

from pydantic import BaseModel, Field, ValidationError
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.output_parsers import JsonOutputParser
from langchain_openai import ChatOpenAI

# URL твоего vLLM/OpenAI-совместимого сервера
VLLM_BASE_URL = os.getenv("VLLM_BASE_URL", "http://vllm.platform-vllm.svc:8000/v1")
LLM_MODEL = os.getenv("LLM_MODEL_NAME", "Qwen/Qwen2.5-Coder-3B-Instruct")
LLM_TEMPERATURE = float(os.getenv("LLM_TEMPERATURE", "0.1"))
LLM_MAX_TOKENS = int(os.getenv("LLM_MAX_TOKENS", "1024"))


# ---- Структурированная схема плана ремедиации ----

class PlanStep(BaseModel):
    id: str = Field(..., description="Шаг плана, короткий ID")
    title: str = Field(..., description="Человекочитаемый заголовок шага")
    action: str = Field(..., description="Точная команда/действие")
    risk: str = Field(..., description="Оценка риска: low/medium/high")


class K8sPatch(BaseModel):
    kind: str
    namespace: str
    name: str
    patch: str


class GitOpsChange(BaseModel):
    path: str
    description: str


class DevInfraPlan(BaseModel):
    summary: str
    steps: List[PlanStep]
    k8s_patches: List[K8sPatch] = []
    gitops_changes: List[GitOpsChange] = []


def build_devinfra_plan_chain() -> JsonOutputParser:
    """
    LangChain-цепочка: описание инцидента + контекст -> JSON-план remediation.
    Используем строгую Pydantic-схему и JsonOutputParser для валидации вывода.
    """
    system = (
        "You are an SRE/DevOps assistant generating safe remediation plans for Kubernetes "
        "and GitOps-based infrastructure. Always return STRICT JSON matching the schema."
    )

    user = (
        "Incident description:\n{incident_description}\n\n"
        "Kubernetes diagnosis (from K8sGPT):\n{k8s_diagnosis}\n\n"
        "RCA graph (services, dependencies, root causes):\n{rca_graph}\n\n"
        "Generate a remediation plan as JSON with fields:\n"
        "{\n"
        '  \"summary\": str,\n'
        '  \"steps\": [{\"id\": str, \"title\": str, \"action\": str, \"risk\": str}],\n'
        '  \"k8s_patches\": [{\"kind\": str, \"namespace\": str, \"name\": str, \"patch\": str}],\n'
        '  \"gitops_changes\": [{\"path\": str, \"description\": str}]\n'
        "}\n"
        "Do NOT include any text outside JSON."
    )

    prompt = ChatPromptTemplate.from_messages(
        [
            ("system", system),
            ("user", user),
        ]
    )

    llm = ChatOpenAI(
        model=LLM_MODEL,
        base_url=VLLM_BASE_URL,
        temperature=LLM_TEMPERATURE,
        max_tokens=LLM_MAX_TOKENS,
    )

    # Парсер всё равно вернёт dict, но мы дополнительно провалидируем Pydantic'ом
    parser = JsonOutputParser()

    chain = prompt | llm | parser
    return chain


async def run_devinfra_plan_chain(
    incident_description: str,
    k8s_diagnosis: Any,
    rca_graph: Any,
) -> Dict[str, Any]:
    """
    Вызывает chain и возвращает JSON-план, который потом может съесть DevInfra.
    В случае ошибки парсинга/валидации кидает исключение с понятным текстом.
    """
    chain = build_devinfra_plan_chain()
    raw = await chain.ainvoke(
        {
            "incident_description": incident_description,
            "k8s_diagnosis": k8s_diagnosis,
            "rca_graph": rca_graph,
        }
    )

    try:
        plan = DevInfraPlan.model_validate(raw)
    except ValidationError as e:
        # Пробрасываем дальше, чтобы flow.py мог сделать fallback на старый REST-вызов
        raise RuntimeError(f"DevInfra plan validation failed: {e}") from e

    return plan.model_dump()
