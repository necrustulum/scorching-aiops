import os
import glob
import subprocess
import tempfile
from typing import List, Dict, Any

from mcp.server import Server
from mcp.types import Tool, ToolInputSchema

server = Server("devinfra-tools")

REPO_ROOT = os.getenv("REPO_ROOT", "/workspace/repo")
KUBECONFIG = os.getenv("KUBECONFIG", "/etc/kubernetes/admin.conf")
GIT_REMOTE = os.getenv("GIT_REMOTE", "origin")
GIT_MAIN_BRANCH = os.getenv("GIT_MAIN_BRANCH", "HEAD")  # как ты уже сделал


def run_cmd(
    cmd: List[str],
    cwd: str | None = None,
    env: Dict[str, str] | None = None,
) -> str:
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        cwd=cwd,
        text=True,
        env=env,
    )
    out, _ = proc.communicate()
    if proc.returncode != 0:
        raise RuntimeError(f"Command failed: {' '.join(cmd)}\n{out}")
    return out


def _has_remote() -> bool:
    try:
        out = run_cmd(["git", "remote"], cwd=REPO_ROOT)
        return bool(out.strip())
    except Exception:
        return False


def _ensure_branch(base_ref: str, target_branch: str) -> None:
    """
    Если ветки нет — создаём от base_ref.
    Если есть — просто checkout.
    base_ref может быть HEAD (локальный), либо origin/main и т.п.
    """
    existing_branches = run_cmd(["git", "branch", "--list", target_branch], cwd=REPO_ROOT)
    if not existing_branches.strip():
        run_cmd(["git", "checkout", "-B", target_branch, base_ref], cwd=REPO_ROOT)
    else:
        run_cmd(["git", "checkout", target_branch], cwd=REPO_ROOT)


@server.tool(
    Tool(
        name="read_repo",
        description="Read files from the monorepo by glob pattern",
        input_schema=ToolInputSchema(
            json_schema={
                "type": "object",
                "properties": {
                    "pattern": {
                        "type": "string",
                        "description": "Glob pattern relative to repo root, e.g. 'apps/**/k8s/*.yaml'",
                    },
                    "max_bytes": {
                        "type": "integer",
                        "description": "Maximum total bytes to return",
                        "default": 200_000,
                    },
                },
                "required": ["pattern"],
            }
        ),
    )
)
def read_repo(pattern: str, max_bytes: int = 200_000) -> Dict[str, str]:
    abs_pattern = os.path.join(REPO_ROOT, pattern)
    result: Dict[str, str] = {}
    total = 0

    for path in sorted(glob.glob(abs_pattern, recursive=True)):
        if not os.path.isfile(path):
            continue
        rel = os.path.relpath(path, REPO_ROOT)
        with open(path, "r", encoding="utf-8", errors="ignore") as f:
            data = f.read()
        if total + len(data) > max_bytes:
            break
        result[rel] = data
        total += len(data)
    return result


@server.tool(
    Tool(
        name="write_repo",
        description="Apply unified diffs to the repo and create a commit",
        input_schema=ToolInputSchema(
            json_schema={
                "type": "object",
                "properties": {
                    "diff": {
                        "type": "string",
                        "description": "Unified diff (patch) to apply at repo root",
                    },
                    "branch": {
                        "type": "string",
                        "description": "Target branch name; if not exists, created from base ref",
                        "default": "feature/devinfra-change",
                    },
                    "commit_message": {
                        "type": "string",
                        "description": "Commit message to use",
                        "default": "DevInfra agent change",
                    },
                    "push": {
                        "type": "boolean",
                        "description": "Whether to push branch to remote (ignored if no remote)",
                        "default": True,
                    },
                },
                "required": ["diff"],
            }
        ),
    )
)
def write_repo(
    diff: str,
    branch: str = "feature/devinfra-change",
    commit_message: str = "DevInfra agent change",
    push: bool = True,
) -> Dict[str, Any]:
    has_remote = _has_remote()

    # Если есть remote — подтягиваем, но не падаем, если не настроен
    if has_remote and GIT_REMOTE:
        try:
            run_cmd(["git", "fetch", GIT_REMOTE], cwd=REPO_ROOT)
        except Exception:
            pass

    # Выбираем базовую ссылку для новой ветки
    if GIT_MAIN_BRANCH and GIT_MAIN_BRANCH != "HEAD" and has_remote:
        base_ref = f"{GIT_REMOTE}/{GIT_MAIN_BRANCH}"
    else:
        base_ref = "HEAD"

    _ensure_branch(base_ref=base_ref, target_branch=branch)

    # Применяем patch
    with tempfile.NamedTemporaryFile("w", delete=False) as tmp:
        tmp.write(diff)
        tmp_path = tmp.name

    try:
        run_cmd(["git", "apply", tmp_path], cwd=REPO_ROOT)
    finally:
        os.remove(tmp_path)

    run_cmd(["git", "status", "--short"], cwd=REPO_ROOT)
    run_cmd(["git", "commit", "-am", commit_message], cwd=REPO_ROOT)

    pushed = False
    if push and has_remote and GIT_REMOTE:
        run_cmd(["git", "push", "-u", GIT_REMOTE, branch], cwd=REPO_ROOT)
        pushed = True

    return {"branch": branch, "pushed": pushed, "base_ref": base_ref}


@server.tool(
    Tool(
        name="generate_k8s_yaml",
        description="Prepare directory and spec file for generated Kubernetes manifests",
        input_schema=ToolInputSchema(
            json_schema={
                "type": "object",
                "properties": {
                    "spec": {
                        "type": "string",
                        "description": "High-level description of the desired services and infrastructure",
                    },
                    "output_dir": {
                        "type": "string",
                        "description": "Path (relative to repo root) to write YAML files into",
                        "default": "apps/generated/k8s",
                    },
                },
                "required": ["spec"],
            }
        ),
    )
)
def generate_k8s_yaml(spec: str, output_dir: str = "apps/generated/k8s") -> Dict[str, Any]:
    target_dir = os.path.join(REPO_ROOT, output_dir)
    os.makedirs(target_dir, exist_ok=True)
    readme_path = os.path.join(target_dir, "SPEC.md")
    with open(readme_path, "w", encoding="utf-8") as f:
        f.write("# High-level spec for generated manifests\n\n")
        f.write(spec)
    return {
        "output_dir": output_dir,
        "note": "Spec stored; DevInfra agent/LLM should generate YAML files here.",
    }


@server.tool(
    Tool(
        name="validate_k8s_yaml",
        description="Validate Kubernetes manifests with kubectl --dry-run=client",
        input_schema=ToolInputSchema(
            json_schema={
                "type": "object",
                "properties": {
                    "manifest_glob": {
                        "type": "string",
                        "description": "Glob pattern of YAML files to validate (relative to repo root)",
                        "default": "apps/**/k8s/*.yaml",
                    }
                },
                "required": [],
            }
        ),
    )
)
def validate_k8s_yaml(manifest_glob: str = "apps/**/k8s/*.yaml") -> Dict[str, Any]:
    manifests = glob.glob(os.path.join(REPO_ROOT, manifest_glob), recursive=True)
    errors: Dict[str, str] = {}
    ok: List[str] = []

    env = os.environ.copy()
    env["KUBECONFIG"] = KUBECONFIG

    for m in manifests:
        try:
            run_cmd(["kubectl", "apply", "--dry-run=client", "-f", m], cwd=REPO_ROOT, env=env)
            ok.append(os.path.relpath(m, REPO_ROOT))
        except RuntimeError as e:
            errors[os.path.relpath(m, REPO_ROOT)] = str(e)

    return {"ok": ok, "errors": errors}


@server.tool(
    Tool(
        name="deploy_via_gitops",
        description="Commit and optionally push branch for Argo CD GitOps sync",
        input_schema=ToolInputSchema(
            json_schema={
                "type": "object",
                "properties": {
                    "branch": {
                        "type": "string",
                        "description": "Branch to push for Argo CD sync",
                    },
                    "commit_message": {
                        "type": "string",
                        "description": "Commit message for deployment",
                        "default": "DevInfra GitOps deploy",
                    },
                    "push": {
                        "type": "boolean",
                        "description": "Whether to push branch to remote (ignored if no remote)",
                        "default": True,
                    },
                },
                "required": ["branch"],
            }
        ),
    )
)
def deploy_via_gitops(
    branch: str,
    commit_message: str = "DevInfra GitOps deploy",
    push: bool = True,
) -> Dict[str, Any]:
    has_remote = _has_remote()

    run_cmd(["git", "checkout", branch], cwd=REPO_ROOT)
    run_cmd(["git", "commit", "-am", commit_message], cwd=REPO_ROOT)

    pushed = False
    if push and has_remote and GIT_REMOTE:
        run_cmd(["git", "push", GIT_REMOTE, branch], cwd=REPO_ROOT)
        pushed = True

    return {"branch": branch, "status": "committed", "pushed": pushed}


@server.tool(
    Tool(
        name="run_tests",
        description="Run tests command in the repo (pytest, go test, etc.)",
        input_schema=ToolInputSchema(
            json_schema={
                "type": "object",
                "properties": {
                    "command": {
                        "type": "string",
                        "description": "Test command to execute",
                        "default": "pytest -q",
                    }
                },
                "required": [],
            }
        ),
    )
)
def run_tests(command: str = "pytest -q") -> Dict[str, Any]:
    parts = command.split()
    out = run_cmd(parts, cwd=REPO_ROOT)
    return {"output": out}


if __name__ == "__main__":
    server.run()
