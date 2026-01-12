"""
Self-Healing Statistics - NoOps Dashboard backend
"""

import logging
from datetime import datetime, timedelta
from typing import Dict, List

from fastapi import APIRouter
from pydantic import BaseModel

logger = logging.getLogger(__name__)
router = APIRouter()


class AutonomousAction(BaseModel):
    id: str
    timestamp: str
    incident_type: str
    action_taken: str
    success: bool
    time_to_resolve_seconds: int
    service: str


class SelfHealingStats(BaseModel):
    total_incidents: int
    auto_resolved: int
    human_intervention: int
    autonomy_rate: float  # percentage
    avg_time_to_auto_fix_seconds: float
    top_auto_fixes: List[Dict[str, int]]


@router.get("/api/self-healing/stats")
async def get_self_healing_stats() -> SelfHealingStats:
    """
    Get overall self-healing statistics
    """
    # В production: query ClickHouse
    # SELECT incident_type, COUNT(*) as count
    # FROM incidents
    # WHERE resolution_method = 'autonomous'
    # GROUP BY incident_type

    return SelfHealingStats(
        total_incidents=142,
        auto_resolved=98,
        human_intervention=44,
        autonomy_rate=69.0,
        avg_time_to_auto_fix_seconds=180,
        top_auto_fixes=[
            {"type": "OOM Kill → Auto-restart", "count": 43},
            {"type": "Network timeout → Circuit breaker", "count": 28},
            {"type": "High CPU → Scale up", "count": 15},
            {"type": "Failed health check → Rollback", "count": 12},
        ],
    )


@router.get("/api/self-healing/history")
async def get_autonomous_actions() -> List[AutonomousAction]:
    """
    Get recent autonomous actions (последние авто-исправления)
    """
    # Mock data
    actions = []
    now = datetime.now()

    for i in range(10):
        actions.append(
            AutonomousAction(
                id=f"auto_{i}",
                timestamp=(now - timedelta(hours=i * 2)).isoformat(),
                incident_type=["oom", "cpu_spike", "latency"][i % 3],
                action_taken=["restart_pod", "scale_up", "enable_circuit_breaker"][
                    i % 3
                ],
                success=i % 5 != 0,  # 80% success rate
                time_to_resolve_seconds=120 + i * 20,
                service=["frontend", "backend", "api-gateway"][i % 3],
            )
        )

    return actions


@router.get("/api/self-healing/timeline")
async def get_autonomy_timeline():
    """
    Get week-by-week autonomy rate trend
    """
    # Mock data для графика
    timeline = []
    now = datetime.now()

    for week in range(12):
        date = now - timedelta(weeks=week)
        autonomy = 50 + week * 2 + (week % 3) * 5  # Simulate growth trend

        timeline.append(
            {
                "week": date.strftime("%Y-W%U"),
                "autonomy_rate": min(autonomy, 85),
                "total_incidents": 100 + week * 5,
                "auto_resolved": int((100 + week * 5) * (min(autonomy, 85) / 100)),
            }
        )

    return {"timeline": list(reversed(timeline))}
