from __future__ import annotations

import os
from typing import Any, Dict

import httpx
from langchain_core.prompts import ChatPromptTemplate
from langchain_openai import ChatOpenAI

VLLM_BASE_URL = os.getenv("VLLM_BASE_URL", "http://vllm.platform-vllm.svc:8000/v1")
LLM_MODEL = os.getenv("LLM_MODEL_NAME", "Qwen/Qwen2.5-Coder-3B-Instruct")
LLM_TEMPERATURE = float(os.getenv("EXPLAIN_LLM_TEMPERATURE", "0.2"))
LLM_MAX_TOKENS = int(os.getenv("EXPLAIN_LLM_MAX_TOKENS", "768"))

AIOPS_ORCH_URL = os.getenv(
    "AIOPS_ORCH_URL",
    "http://aiops-orchestrator.platform-aiops-orchestrator.svc:8001",
)


async def _get_docs_snippet(url: str) -> str:
    async with httpx.AsyncClient() as client:
        resp = await client.get(
            f"{AIOPS_ORCH_URL}/api/aiops/docs", params={"url": url}, timeout=15.0
        )
        resp.raise_for_status()
        data = resp.json()
        return data.get("snippet", "")


def build_explain_chain():
    system = (
        "You are an SRE explaining incidents to humans. "
        "Given an RCA graph and diagnostics, produce a concise explanation "
        "of root cause, blast radius, and proposed fix in Russian."
    )

    user = (
        "RCA graph JSON:\n{rca_graph}\n\n"
        "Kubernetes diagnosis:\n{k8s_diagnosis}\n\n"
        "Relevant documentation snippets:\n{docs_snippets}\n\n"
        "Explain for on-call engineer:\n"
        "- What failed and why.\n"
        "- Which services/users are impacted.\n"
        "- Which remediation plan is proposed.\n"
        "Answer in 3-6 short paragraphs."
    )

    prompt = ChatPromptTemplate.from_messages(
        [
            ("system", system),
            ("user", user),
        ]
    )

    # Локальный vLLM через OpenAI‑совместимый API: нужен api_key, даже если он фиктивный.
    # Это соответствует требованиям клиента OpenAI / langchain-openai. [web:15][web:22][web:25]
    llm = ChatOpenAI(
        model=LLM_MODEL,
        base_url=VLLM_BASE_URL,
        api_key=os.getenv("OPENAI_API_KEY", "local-vllm-dummy"),
        temperature=LLM_TEMPERATURE,
        max_tokens=LLM_MAX_TOKENS,
    )

    return prompt | llm


async def run_explain_chain(
    rca_graph: Any,
    k8s_diagnosis: Any,
    docs_urls: list[str],
) -> str:
    docs_snippets: list[str] = []
    for url in docs_urls:
        try:
            snippet = await _get_docs_snippet(url)
            if snippet:
                docs_snippets.append(f"{url}\n{snippet}")
        except Exception:
            # не роняем цепочку, если один из доков не загрузился
            continue

    chain = build_explain_chain()
    result = await chain.ainvoke(
        {
            "rca_graph": rca_graph,
            "k8s_diagnosis": k8s_diagnosis,
            "docs_snippets": "\n\n".join(docs_snippets),
        }
    )
    return str(result.content)
