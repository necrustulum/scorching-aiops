# services/aiops-orchestrator/docs_tool.py
from __future__ import annotations

import os
import re
from typing import List

import httpx


ALLOWED_DOC_PREFIXES: List[str] = [
    "https://kubernetes.io/docs/",
    "https://kubernetes.io/blog/",
    "https://prometheus.io/docs/",
    "https://grafana.com/docs/",
]

MAX_DOC_CHARS = int(os.getenv("MAX_DOC_CHARS", "4000"))


class DocsToolError(Exception):
    pass


def _is_allowed_url(url: str) -> bool:
    return any(url.startswith(p) for p in ALLOWED_DOC_PREFIXES)


def _strip_html(text: str) -> str:
    text = re.sub(r"<script.*?>.*?</script>", "", text, flags=re.S)
    text = re.sub(r"<style.*?>.*?</style>", "", text, flags=re.S)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"\s+", " ", text)
    return text.strip()


async def fetch_doc_snippet(url: str) -> str:
    if not _is_allowed_url(url):
        raise DocsToolError("URL is not allowed for security reasons")
    async with httpx.AsyncClient() as client:
        resp = await client.get(url, timeout=15.0)
        resp.raise_for_status()
        text = _strip_html(resp.text)
        return text[:MAX_DOC_CHARS]
