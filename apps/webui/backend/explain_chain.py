from __future__ import annotations

import os
from typing import Any

import httpx
from langchain_core.prompts import ChatPromptTemplate

from llm_factory import build_chat_llm

AIOPS_ORCH_URL = os.getenv(
    "AIOPS_ORCH_URL",
    "http://aiops-orchestrator.platform-aiops-orchestrator.svc:8001",
)


async def _get_docs_snippet(url: str) -> str:
    async with httpx.AsyncClient() as client:
        resp = await client.get(
            f"{AIOPS_ORCH_URL}/api/aiops/docs",
            params={"url": url},
            timeout=15.0,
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

    llm, model_name = build_chat_llm()
    # Возвращаем сразу и chain, и имя модели
    chain = prompt | llm
    return chain, model_name


async def run_explain_chain(
    rca_graph: Any,
    k8s_diagnosis: Any,
    docs_urls: list[str],
) -> tuple[str, str]:
    """
    Возвращает (explanation_text, model_name).
    """
    docs_snippets: list[str] = []
    for url in docs_urls:
        try:
            snippet = await _get_docs_snippet(url)
            if snippet:
                docs_snippets.append(f"{url}\n{snippet}")
        except Exception:
            continue

    chain, model_name = build_explain_chain()
    result = await chain.ainvoke(
        {
            "rca_graph": rca_graph,
            "k8s_diagnosis": k8s_diagnosis,
            "docs_snippets": "\n\n".join(docs_snippets),
        }
    )
    return str(result.content), model_name
