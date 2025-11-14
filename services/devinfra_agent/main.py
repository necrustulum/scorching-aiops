import os
import json
import logging
from typing import List, Dict, Any

import httpx
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

# --- ENV from k8s (учитываем оба варианта имён) ---
REFACT_API_URL = (
    os.getenv("REFACT_API_URL")
    or os.getenv("REFACTAPIURL")
    or "http://refact-agent.platform-agent-server.svc:8001/v1/chat/completions"
)
REFACT_API_KEY = (
    os.getenv("REFACT_API_KEY")
    or os.getenv("REFACTAPIKEY")
    or "devinfra-key"
)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("devinfra-agent")

app = FastAPI(title="DevInfra Agent", version="1.0.0")


class RequestSpec(BaseModel):
    description: str
    target_branch: str = "feature/ai-generated-service"
    dry_run: bool = True


class PlanStep(BaseModel):
    name: str
    description: str
    type: str  # code | infra | tests | deploy


class Plan(BaseModel):
    steps: List[PlanStep]
    branch: str


class ApplyResult(BaseModel):
    branch: str
    pr_created: bool
    validation_errors: Dict[str, Any] | None = None


async def call_refact(
    system_prompt: str,
    user_prompt: str,
    tools: List[Dict[str, Any]] | None = None,
) -> Dict[str, Any]:
    headers = {"Authorization": f"Bearer {REFACT_API_KEY}"}
    payload: Dict[str, Any] = {
        "model": "llama3.1-8b",
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        "temperature": 0.2,
    }
    if tools:
        payload["tools"] = tools
        payload["tool_choice"] = "auto"
    async with httpx.AsyncClient(timeout=120.0) as client:
        resp = await client.post(REFACT_API_URL, headers=headers, json=payload)
        if resp.status_code != 200:
            raise HTTPException(status_code=500, detail=f"Refact error: {resp.text}")
        return resp.json()


def devinfra_tools_definitions() -> List[Dict[str, Any]]:
    return [
        {
            "type": "function",
            "function": {
                "name": "read_repo",
                "description": "Read files from the monorepo by glob pattern",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "pattern": {"type": "string"},
                        "max_bytes": {"type": "integer"},
                    },
                    "required": ["pattern"],
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": "write_repo",
                "description": "Apply unified diff and commit",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "diff": {"type": "string"},
                        "branch": {"type": "string"},
                        "commit_message": {"type": "string"},
                        "push": {"type": "boolean"},
                    },
                    "required": ["diff"],
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": "generate_k8s_yaml",
                "description": "Prepare directory for generated YAML",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "spec": {"type": "string"},
                        "output_dir": {"type": "string"},
                    },
                    "required": ["spec"],
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": "validate_k8s_yaml",
                "description": "Validate manifests via kubectl --dry-run",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "manifest_glob": {"type": "string"},
                    },
                    "required": [],
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": "run_tests",
                "description": "Run tests (pytest, go test, etc.)",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "command": {"type": "string"},
                    },
                    "required": [],
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": "deploy_via_gitops",
                "description": "Commit and push branch for Argo CD sync",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "branch": {"type": "string"},
                        "commit_message": {"type": "string"},
                    },
                    "required": ["branch"],
                },
            },
        },
    ]


@app.post("/api/devinfra/plan", response_model=Plan)
async def plan_infra(req: RequestSpec) -> Plan:
    system_prompt = (
        "You are a DevOps Planner agent. "
        "Given a high-level user request to build or modify a system, "
        "produce a JSON plan with steps (name, description, type=code|infra|tests|deploy). "
        "Do NOT write code, only plan."
    )
    user_prompt = (
        f"User request:\n{req.description}\n\n"
        "Output strict JSON with fields: steps[].name, steps[].description, steps[].type."
    )
    resp = await call_refact(system_prompt, user_prompt)
    content = resp["choices"][0]["message"]["content"]
    try:
        data = json.loads(content)
    except Exception as exc:
        logger.error("Planner returned non-JSON content: %s", content)
        raise HTTPException(status_code=500, detail=f"Planner error: {exc}")

    steps = [PlanStep(**s) for s in data.get("steps", [])]
    if not steps:
        raise HTTPException(status_code=500, detail="Planner produced empty plan")

    return Plan(steps=steps, branch=req.target_branch)


@app.post("/api/devinfra/apply", response_model=ApplyResult)
async def apply_plan(req: RequestSpec) -> ApplyResult:
    plan = await plan_infra(req)
    tools = devinfra_tools_definitions()

    # Coder + Infra‑Generator
    system_prompt = (
        "You are a multi-role DevOps agent (Coder + Infra-Generator). "
        "You receive a high-level request and a JSON plan. "
        "Use tools to inspect the repo, modify code (Next.js, FastAPI, etc.), "
        "and generate Kubernetes manifests consistent with the existing platform structure. "
        "Prefer small, incremental diffs and avoid destructive operations."
    )
    user_prompt = (
        f"User request:\n{req.description}\n\n"
        f"Plan JSON:\n{plan.json()}\n\n"
        "Follow these stages:\n"
        "1) Use read_repo to inspect existing structure.\n"
        "2) For code changes, construct unified diffs and call write_repo.\n"
        "3) For infrastructure, call generate_k8s_yaml with a textual spec and then write_repo with YAML files.\n"
        "4) Prepare the target Git branch for GitOps deployment."
    )

    resp_apply = await call_refact(system_prompt, user_prompt, tools=tools)
    logger.info("DevInfra apply tools result: %s", resp_apply)

    # Validator
    system_prompt_validator = (
        "You are a Validator agent. "
        "Ensure that 'validate_k8s_yaml' and 'run_tests' tools are called "
        "for the new changes. If there are validation errors, summarize them."
    )
    user_prompt_validator = (
        "Run validation for the manifests and services affected by the previous step. "
        "Use validate_k8s_yaml and run_tests."
    )
    resp_val = await call_refact(system_prompt_validator, user_prompt_validator, tools=tools)
    logger.info("DevInfra validation tools result: %s", resp_val)

    validation_errors: Dict[str, Any] = {}

    # Reviewer / Safety‑agent
    system_prompt_reviewer = (
        "You are a Reviewer/Safety agent. "
        "Conceptually check that no dangerous operations were introduced: "
        "no privileged pods, no hostPath mounts to '/', reasonable resource limits, "
        "and restricted NetworkPolicies. "
        "If you find issues, describe them; otherwise approve."
    )
    user_prompt_reviewer = (
        "Review the recent changes conceptually based on the previous tool calls "
        "and mention any security concerns."
    )
    resp_rev = await call_refact(system_prompt_reviewer, user_prompt_reviewer)
    logger.info("DevInfra review result: %s", resp_rev)

    if req.dry_run:
        return ApplyResult(branch=plan.branch, pr_created=False, validation_errors=validation_errors)

    # Deploy via GitOps
    system_prompt_deploy = (
        "Ensure that 'deploy_via_gitops' has been called on the target branch. "
        "If not, call it now."
    )
    user_prompt_deploy = f"Target branch for deployment: {plan.branch}"
    resp_dep = await call_refact(system_prompt_deploy, user_prompt_deploy, tools=tools)
    logger.info("DevInfra deploy result: %s", resp_dep)

    return ApplyResult(branch=plan.branch, pr_created=True, validation_errors=validation_errors)


@app.get("/api/devinfra/health")
async def health() -> Dict[str, str]:
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
