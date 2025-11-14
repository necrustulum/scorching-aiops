import os

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

router = APIRouter(prefix="/api/devinfra", tags=["devinfra"])

DEVINFRA_URL = os.getenv(
    "DEVINFRA_URL",
    "http://devinfra-agent.platform-devinfra.svc:8000",
)


class DevInfraRequest(BaseModel):
    description: str
    dry_run: bool = True


@router.post("/plan")
async def devinfra_plan(req: DevInfraRequest):
    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.post(
            f"{DEVINFRA_URL}/api/devinfra/plan",
            json={"description": req.description, "dry_run": req.dry_run},
        )
        if resp.status_code != 200:
            raise HTTPException(status_code=resp.status_code, detail=resp.text)
        return resp.json()


@router.post("/apply")
async def devinfra_apply(req: DevInfraRequest):
    async with httpx.AsyncClient(timeout=300.0) as client:
        resp = await client.post(
            f"{DEVINFRA_URL}/api/devinfra/apply",
            json={"description": req.description, "dry_run": req.dry_run},
        )
        if resp.status_code != 200:
            raise HTTPException(status_code=resp.status_code, detail=resp.text)
        return resp.json()
