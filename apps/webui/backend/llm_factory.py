# apps/webui/backend/llm_factory.py
from __future__ import annotations

import os
from typing import Literal

from langchain_openai import ChatOpenAI
from langchain_ollama import ChatOllama  # pip install langchain-ollama


PROVIDER = os.getenv("LLM_PROVIDER", "vllm").lower()  # "vllm" | "ollama-openai" | "ollama"
VLLM_BASE_URL = os.getenv("VLLM_BASE_URL", "http://vllm.platform-vllm.svc:8000/v1")
OLLAMA_OPENAI_BASE_URL = os.getenv(
    "OLLAMA_OPENAI_BASE_URL", "http://ollama.platform-ollama.svc.cluster.local:11434/v1"
)
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL_NAME", "qwen2.5-coder:3b")
LLM_MODEL = os.getenv("LLM_MODEL_NAME", "Qwen/Qwen2.5-Coder-3B-Instruct")
LLM_TEMPERATURE = float(os.getenv("EXPLAIN_LLM_TEMPERATURE", "0.2"))
LLM_MAX_TOKENS = int(os.getenv("EXPLAIN_LLM_MAX_TOKENS", "768"))


def build_chat_llm():
    """
    Возвращает Chat‑модель для объяснений RCA, в зависимости от LLM_PROVIDER.

    LLM_PROVIDER:
      - "vllm"          — vLLM OpenAI-compatible сервер
      - "ollama-openai"— Ollama в режиме OpenAI Chat Completions API
      - "ollama"       — прямой клиент langchain_ollama.ChatOllama
    """
    if PROVIDER == "vllm":
        return ChatOpenAI(
            model=LLM_MODEL,
            base_url=VLLM_BASE_URL,
            api_key=os.getenv("OPENAI_API_KEY", "local-vllm-dummy"),
            temperature=LLM_TEMPERATURE,
            max_tokens=LLM_MAX_TOKENS,
        )

    if PROVIDER == "ollama-openai":
        # Ollama 0.1.34+ умеет OpenAI Chat Completions API на /v1/chat/completions. [web:51][web:48][web:56]
        return ChatOpenAI(
            model=OLLAMA_MODEL,
            base_url=OLLAMA_OPENAI_BASE_URL,
            api_key=os.getenv("OLLAMA_OPENAI_KEY", "ollama-dummy-key"),
            temperature=LLM_TEMPERATURE,
            max_tokens=LLM_MAX_TOKENS,
        )

    if PROVIDER == "ollama":
        # Непосредственная интеграция с Ollama. [web:42][web:45]
        return ChatOllama(
            model=OLLAMA_MODEL,
            temperature=LLM_TEMPERATURE,
            num_predict=LLM_MAX_TOKENS,
        )

    # Fallback: vLLM
    return ChatOpenAI(
        model=LLM_MODEL,
        base_url=VLLM_BASE_URL,
        api_key=os.getenv("OPENAI_API_KEY", "local-vllm-dummy"),
        temperature=LLM_TEMPERATURE,
        max_tokens=LLM_MAX_TOKENS,
    )
