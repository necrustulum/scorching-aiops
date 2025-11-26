from __future__ import annotations
import os, httpx
from langchain_openai import ChatOpenAI
from langchain_ollama import ChatOllama  # pip install -U langchain-ollama

PROVIDER = os.getenv("LLM_PROVIDER", "ollama-openai").lower()  # по умолчанию ollama-openai
VLLM_BASE_URL = os.getenv("VLLM_BASE_URL", "http://vllm.platform-vllm.svc:8000/v1")
LLM_MODEL = os.getenv("LLM_MODEL_NAME", "Qwen/Qwen2.5-Coder-3B-Instruct")

OLLAMA_OPENAI_BASE_URL = os.getenv(
    "OLLAMA_OPENAI_BASE_URL",
    "http://ollama.platform-ollama.svc.cluster.local:11434/v1",
)
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL_NAME", "qwen2.5-coder:3b")
OLLAMA_HOST = os.getenv(  # базовый URL для прямого клиента
    "OLLAMA_HOST",
    "http://ollama.platform-ollama.svc.cluster.local:11434",
)

LLM_TEMPERATURE = float(os.getenv("EXPLAIN_LLM_TEMPERATURE", "0.2"))
LLM_MAX_TOKENS = int(os.getenv("EXPLAIN_LLM_MAX_TOKENS", "768"))

def _is_openai_compatible_alive(base_url: str) -> bool:
    # Ollama/vLLM должны иметь /v1/models, проверяем за 2 сек. [web:64][web:18]
    url = base_url.rstrip("/") + "/models"
    try:
        with httpx.Client(timeout=2.0) as c:
            r = c.get(url)
            return r.status_code == 200
    except Exception:
        return False

def build_chat_llm():
    """
    Возвращает Chat‑модель:
      - vllm: OpenAI‑совместимый endpoint
      - ollama-openai: OpenAI‑совместимый endpoint Ollama; если недоступен — fallback на ChatOllama
      - ollama: всегда прямой ChatOllama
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
        if _is_openai_compatible_alive(OLLAMA_OPENAI_BASE_URL):
            return ChatOpenAI(
                model=OLLAMA_MODEL,
                base_url=OLLAMA_OPENAI_BASE_URL,
                api_key=os.getenv("OLLAMA_OPENAI_KEY", "ollama-dummy-key"),
                temperature=LLM_TEMPERATURE,
                max_tokens=LLM_MAX_TOKENS,
            )
        # Fallback: прямой клиент Ollama. [web:42]
        return ChatOllama(
            model=OLLAMA_MODEL,
            base_url=OLLAMA_HOST,
            temperature=LLM_TEMPERATURE,
            num_predict=LLM_MAX_TOKENS,
        )

    if PROVIDER == "ollama":
        return ChatOllama(
            model=OLLAMA_MODEL,
            base_url=OLLAMA_HOST,
            temperature=LLM_TEMPERATURE,
            num_predict=LLM_MAX_TOKENS,
        )

    # дефолт: vLLM
    return ChatOpenAI(
        model=LLM_MODEL,
        base_url=VLLM_BASE_URL,
        api_key=os.getenv("OPENAI_API_KEY", "local-vllm-dummy"),
        temperature=LLM_TEMPERATURE,
        max_tokens=LLM_MAX_TOKENS,
    )
