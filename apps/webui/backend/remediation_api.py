# apps/webui/backend/remediation_api.py
import time
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from aiokafka import AIOKafkaProducer

from main import get_kafka_producer, get_kafka_topic

router = APIRouter()


class RemediationTriggerRequest(BaseModel):
    incident_id: str = Field(
        ..., description="Идентификатор инцидента (из Neo4j/ClickHouse)"
    )
    service: str = Field(..., description="Имя сервиса/Deployment в Kubernetes")
    namespace: str = Field(..., description="Namespace сервиса в Kubernetes")
    strategy: Literal["restart_pod", "scale_up", "scale_down", "canary_rollout"] = (
        Field(
            ...,
            description="Стратегия ремедиации, выбираемая агентом",
        )
    )


class RemediationTriggerResponse(BaseModel):
    command_id: str
    status: str = "queued"


@router.post("/remediation/trigger", response_model=RemediationTriggerResponse)
async def trigger_remediation(
    body: RemediationTriggerRequest,
    producer: AIOKafkaProducer = Depends(get_kafka_producer),
    topic: str = Depends(get_kafka_topic),
) -> RemediationTriggerResponse:
    """
    Точка входа для WebUI/агента:
    вместо mock-таймера кладём задачу в Kafka, которую подберёт Go-контроллер.
    """
    command_id = str(uuid.uuid4())
    event = {
        "command_id": command_id,
        "incident_id": body.incident_id,
        "service": body.service,
        "namespace": body.namespace,
        "strategy": body.strategy,
        "created_at": int(time.time() * 1000),
        "source": "webui",
    }

    try:
        await producer.send_and_wait(topic, event)
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to enqueue remediation command: {exc}"
        )

    return RemediationTriggerResponse(command_id=command_id)
