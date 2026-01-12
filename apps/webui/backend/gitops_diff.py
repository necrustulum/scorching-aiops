"""
GitOps Diff Viewer - показывает изменения перед коммитом
"""

import difflib
import logging
from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

logger = logging.getLogger(__name__)
router = APIRouter()


class DiffRequest(BaseModel):
    old_manifest: str
    new_manifest: str
    context_lines: int = 3


class GitOpsCommit(BaseModel):
    branch: str
    message: str
    manifest: str
    path: str  # e.g., "apps/myapp/deployment.yaml"
    dry_run: bool = True


@router.post("/api/gitops/diff")
async def generate_diff(request: DiffRequest):
    """
    Generate unified diff между старым и новым манифестом
    """
    old_lines = request.old_manifest.splitlines(keepends=True)
    new_lines = request.new_manifest.splitlines(keepends=True)

    diff = difflib.unified_diff(
        old_lines,
        new_lines,
        fromfile="current",
        tofile="proposed",
        lineterm="",
        n=request.context_lines,
    )

    diff_text = "".join(diff)

    # Parse diff для UI highlighting
    changes = {"additions": 0, "deletions": 0, "modifications": 0}

    for line in diff_text.split("\n"):
        if line.startswith("+") and not line.startswith("+++"):
            changes["additions"] += 1
        elif line.startswith("-") and not line.startswith("---"):
            changes["deletions"] += 1

    changes["modifications"] = min(changes["additions"], changes["deletions"])

    return {
        "diff": diff_text,
        "changes": changes,
        "summary": f"+{changes['additions']} -{changes['deletions']}",
    }


@router.post("/api/gitops/commit")
async def commit_to_git(request: GitOpsCommit):
    """
    Commit изменения в Git repo (GitOps workflow)

    Production implementation:
    1. Clone/pull ArgoCD git repo
    2. Write manifest to path
    3. Git commit + push
    4. ArgoCD auto-detects change
    """
    if request.dry_run:
        return {
            "status": "dry_run",
            "message": f"Would commit to branch '{request.branch}'",
            "path": request.path,
            "commit_message": request.message,
        }

    # Production: use GitPython library
    logger.info(f"GitOps commit: {request.path} to {request.branch}")

    return {
        "status": "committed",
        "branch": request.branch,
        "commit_sha": "abc123def456",  # Mock
        "argocd_sync": "pending",
        "pr_url": f"https://github.com/org/repo/pull/42",  # Mock
    }
