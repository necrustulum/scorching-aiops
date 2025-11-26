from __future__ import annotations

import os
from langchain_openai import ChatOpenAI

# По умолчанию используем Ollama в режиме OpenAI-совместимого API
PROVIDER = os.getenv("LLM_PROVIDER", "ollama-openai").lower()  # "vllm" | "ollama-openai"

VLLM_BASE_URL = os.getenv("VLLM_BASE_URL", "http://vllm.platform-vllm.svc:8000/v1")
LLM_MODEL = os.getenv("LLM_MODEL_NAME", "Qwen/Qwen2.5-Coder-3B-Instruct")

OLLAMA_OPENAI_BASE_URL = os.getenv(
    "OLLAMA_OPENAI_BASE_URL",
    "http://ollama.platform-ollama.svc.cluster.local:11434/v1",
)
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL_NAME", "qwen2.5-coder:3b")

LLM_TEMPERATURE = float(os.getenv("EXPLAIN_LLM_TEMPERATURE", "0.2"))
LLM_MAX_TOKENS = int(os.getenv("EXPLAIN_LLM_MAX_TOKENS", "768"))


def build_chat_llm():
    """
    Возвращает Chat-модель для объяснений RCA.

    LLM_PROVIDER:
      - "vllm"          — vLLM OpenAI-compatible сервер
      - "ollama-openai" — Ollama с OpenAI Chat Completions API
    """
    if PROVIDER == "vllm":
        return ChatOpenAI(
            model=LLM_MODEL,
            base_url=VLLM_BASE_URL,
            api_key=os.getenv("OPENAI_API_KEY", "local-vllm-dummy"),
            temperature=LLM_TEMPERATURE,
            max_tokens=LLM_MAX_TOKENS,
        )

    # По умолчанию Ollama через OpenAI-совместимый endpoint.
    # Нужна версия Ollama с поддержкой OpenAI Chat API. [web:51]
    return ChatOpenAI(
        model=OLLAMA_MODEL,
        base_url=OLLAMA_OPENAI_BASE_URL,
        api_key=os.getenv("OLLAMA_OPENAI_KEY", "ollama-dummy-key"),
        temperature=LLM_TEMPERATURE,
        max_tokens=LLM_MAX_TOKENS,
    )
