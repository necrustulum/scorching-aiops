"""
Real-time DevInfra Agent monitoring via Server-Sent Events (SSE)
Modern approach 2026: SSE для uni-directional streaming
"""

import asyncio
import json
import logging
from datetime import datetime
from typing import AsyncGenerator, Optional

from fastapi import APIRouter, Request
from sse_starlette.sse import EventSourceResponse

logger = logging.getLogger(__name__)
router = APIRouter()

# In-memory event store (для demo; в production используй Redis/Kafka)
_event_subscribers: dict[str, list[asyncio.Queue]] = {}


async def devinfra_event_generator(
    namespace: str = "all",
) -> AsyncGenerator[dict, None]:
    """
    Generator для SSE stream событий DevInfra Agent
    """
    queue: asyncio.Queue = asyncio.Queue()

    # Register subscriber
    if namespace not in _event_subscribers:
        _event_subscribers[namespace] = []
    _event_subscribers[namespace].append(queue)

    try:
        # Initial connection event
        yield {
            "event": "connected",
            "data": json.dumps(
                {
                    "timestamp": datetime.now().isoformat(),
                    "namespace": namespace,
                    "message": "Connected to DevInfra stream",
                }
            ),
            "retry": 5000,
        }

        # Heartbeat task
        last_heartbeat = datetime.now()

        while True:
            try:
                # Wait for event with timeout
                event_data = await asyncio.wait_for(queue.get(), timeout=30.0)

                yield {
                    "event": "devinfra_update",
                    "data": json.dumps(event_data),
                    "id": event_data.get("id", ""),
                    "retry": 5000,
                }

            except asyncio.TimeoutError:
                # Send heartbeat
                yield {
                    "event": "heartbeat",
                    "data": json.dumps({"timestamp": datetime.now().isoformat()}),
                    "retry": 5000,
                }

    except asyncio.CancelledError:
        logger.info(f"SSE connection closed for namespace: {namespace}")
    finally:
        # Unregister subscriber
        if namespace in _event_subscribers:
            _event_subscribers[namespace].remove(queue)


@router.get("/api/devinfra/stream")
async def stream_devinfra_events(request: Request, namespace: str = "all"):
    """
    SSE endpoint для real-time мониторинга DevInfra Agent

    Usage:
    ```javascript
    const eventSource = new EventSource('/api/devinfra/stream?namespace=production');
    eventSource.addEventListener('devinfra_update', (e) => {
        const event = JSON.parse(e.data);
        console.log('Agent event:', event);
    });
    ```
    """
    return EventSourceResponse(
        devinfra_event_generator(namespace),
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/api/devinfra/publish")
async def publish_devinfra_event(event: dict, namespace: str = "default"):
    """
    Publish event to all subscribers (вызывается из orchestrator)
    """
    event_with_meta = {
        **event,
        "id": f"evt_{datetime.now().timestamp()}",
        "timestamp": datetime.now().isoformat(),
        "namespace": namespace,
    }

    # Broadcast to subscribers
    for ns in ["all", namespace]:
        if ns in _event_subscribers:
            for queue in _event_subscribers[ns]:
                try:
                    await queue.put(event_with_meta)
                except:
                    pass

    return {"status": "published", "event_id": event_with_meta["id"]}


# Mock event generator для демо
@router.post("/api/devinfra/mock-event")
async def create_mock_event(step: str = "observe", status: str = "running"):
    """
    Create a mock event для тестирования UI без реального оркестратора
    """
    event = {
        "step": step,
        "status": status,
        "details": {
            "message": f"Mock {step} step",
            "duration_ms": 1234,
            "actions": ["action1", "action2"],
        },
    }

    await publish_devinfra_event(event, namespace="default")
    return {"status": "created", "event": event}
