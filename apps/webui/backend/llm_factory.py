from __future__ import annotations

import os
from typing import Tuple

import httpx
from langchain_openai import ChatOpenAI

# Какой провайдер использовать: "vllm" или "ollama-openai".
# По умолчанию — Ollama через OpenAI-совместимый API.
PROVIDER = os.getenv("LLM_PROVIDER", "ollama-openai").lower()

VLLM_BASE_URL = os.getenv(
    "VLLM_BASE_URL",
    "http://vllm.platform-vllm.svc:8000/v1",
)
OLLAMA_OPENAI_BASE_URL = os.getenv(
    "OLLAMA_OPENAI_BASE_URL",
    "http://ollama.platform-ollama.svc.cluster.local:11434/v1",
)

# Эти env теперь НЕ обязательны. Если не заданы, модель выберется динамически.
LLM_MODEL_ENV = os.getenv("LLM_MODEL_NAME")  # для vLLM
OLLAMA_MODEL_ENV = os.getenv("OLLAMA_MODEL_NAME")  # для Ollama

LLM_TEMPERATURE = float(os.getenv("EXPLAIN_LLM_TEMPERATURE", "0.2"))
LLM_MAX_TOKENS = int(os.getenv("EXPLAIN_LLM_MAX_TOKENS", "768"))


def _pick_model_from_openai_server(base_url: str, explicit_name: str | None) -> str:
    """
    Возвращает имя модели для OpenAI-совместимого сервера.

    Приоритет:
      1) Явно заданное имя через env (explicit_name).
      2) Первая модель из /v1/models.
    """
    if explicit_name:
        return explicit_name

    url = f"{base_url.rstrip('/')}/models"
    # Для vLLM и Ollama OpenAI-режима эндпоинт /v1/models стандартный. [web:18][web:41][web:51]
    with httpx.Client(timeout=3.0) as client:
        resp = client.get(url)
        resp.raise_for_status()
        data = resp.json()

    models = data.get("data") or data.get("models") or []
    if not models:
        raise RuntimeError(f"No models returned from {url}")

    # OpenAI-совместимые серверы обычно отдают список {id: "..."} или {name: "..."}. [web:18][web:41][web:51]
    first = models[0]
    name = first.get("id") or first.get("name")
    if not name:
        raise RuntimeError(f"Cannot determine model name from {first}")
    return name


def select_model_name() -> Tuple[str, str]:
    """
    Возвращает пару (provider, model_name), где:
      provider ∈ {"vllm", "ollama-openai"}
      model_name — выбранная модель (из env или динамически из /v1/models).
    """
    provider = PROVIDER
    if provider == "vllm":
        model_name = _pick_model_from_openai_server(VLLM_BASE_URL, LLM_MODEL_ENV)
        return provider, model_name

    # По умолчанию используем Ollama OpenAI-режим.
    provider = "ollama-openai"
    model_name = _pick_model_from_openai_server(
        OLLAMA_OPENAI_BASE_URL, OLLAMA_MODEL_ENV
    )
    return provider, model_name


def build_chat_llm() -> Tuple[ChatOpenAI, str]:
    """
    Строит ChatOpenAI и возвращает (llm, model_name), чтобы main.py мог
    показать в UI, какая модель фактически использована.
    """
    provider, model_name = select_model_name()

    if provider == "vllm":
        llm = ChatOpenAI(
            model=model_name,
            base_url=VLLM_BASE_URL,
            api_key=os.getenv("OPENAI_API_KEY", "local-vllm-dummy"),
            temperature=LLM_TEMPERATURE,
            max_tokens=LLM_MAX_TOKENS,
        )
        return llm, model_name

    # Ollama OpenAI-совместимый endpoint. [web:51]
    llm = ChatOpenAI(
        model=model_name,
        base_url=OLLAMA_OPENAI_BASE_URL,
        api_key=os.getenv("OLLAMA_OPENAI_KEY", "ollama-dummy-key"),
        temperature=LLM_TEMPERATURE,
        max_tokens=LLM_MAX_TOKENS,
    )
    return llm, model_name
