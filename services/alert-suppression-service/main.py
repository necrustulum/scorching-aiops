#!/usr/bin/env python3
"""
Alert Suppression Service: адаптивное подавление шума алертов.
Использует историческую частоту алертов в ClickHouse для вычисления динамических порогов.
"""
import os
import logging
from typing import Dict, Any, List
from datetime import datetime, timedelta

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from clickhouse_driver import Client as CHClient
import pandas as pd
import numpy as np

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="Alert Suppression Service")

CH_HOST = os.getenv("CLICKHOUSE_HOST", "clickhouse.platform-clickhouse.svc.cluster.local")
CH_PORT = int(os.getenv("CLICKHOUSE_PORT", "9000"))
CH_DB = os.getenv("CLICKHOUSE_DB", "otel")

ch = CHClient(host=CH_HOST, port=CH_PORT, database=CH_DB)


class AlertEvent(BaseModel):
    alert_id: str
    alert_name: str
    severity: str
    timestamp: float
    labels: Dict[str, Any]


class SuppressionPolicy(BaseModel):
    alert_name: str
    window_hours: int
    threshold_lower: float
    threshold_upper: float
    suppress: bool


def calculate_envelope_policy(alert_name: str, lookback_days: int = 7) -> SuppressionPolicy:
    query = f"""
        SELECT toStartOfHour(timestamp) as ts, COUNT(*) as count
        FROM otel.alerts_history
        WHERE alert_name = %(name)s
          AND timestamp >= now() - INTERVAL {lookback_days} DAY
        GROUP BY ts
        ORDER BY ts
    """
    rows = ch.execute(query, {"name": alert_name})
    if not rows:
        return SuppressionPolicy(
            alert_name=alert_name,
            window_hours=24,
            threshold_lower=0.0,
            threshold_upper=0.0,
            suppress=False,
        )

    df = pd.DataFrame(rows, columns=["ts", "count"])
    mean_count = df["count"].mean()
    std_count = df["count"].std() if len(df) > 1 else 0.0

    lower = max(0.0, mean_count - 2 * std_count)
    upper = mean_count + 2 * std_count

    logger.info(
        "Policy for %s: mean=%.2f std=%.2f bounds=[%.2f, %.2f]",
        alert_name,
        mean_count,
        std_count,
        lower,
        upper,
    )

    return SuppressionPolicy(
        alert_name=alert_name,
        window_hours=24,
        threshold_lower=lower,
        threshold_upper=upper,
        suppress=True,
    )


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/api/suppression/evaluate")
def evaluate(event: AlertEvent):
    policy = calculate_envelope_policy(event.alert_name)

    query = """
        SELECT COUNT(*) as count
        FROM otel.alerts_history
        WHERE alert_name = %(name)s
          AND timestamp >= now() - INTERVAL 24 HOUR
    """
    try:
        rows = ch.execute(query, {"name": event.alert_name})
        current = rows[0][0] if rows else 0
    except Exception as e:
        logger.error("Error fetching current count for %s: %s", event.alert_name, e)
        current = 0

    if policy.suppress and policy.threshold_lower <= current <= policy.threshold_upper:
        return {
            "suppress": True,
            "reason": f"frequency {current} within [{policy.threshold_lower:.1f}, {policy.threshold_upper:.1f}]",
            "policy": policy.dict(),
        }

    return {
        "suppress": False,
        "reason": f"frequency {current} outside envelope or no policy",
        "policy": policy.dict(),
    }


@app.get("/api/suppression/policies")
def list_policies():
    query = """
        SELECT alert_name, COUNT(*) as count
        FROM otel.alerts_history
        WHERE timestamp >= now() - INTERVAL 7 DAY
        GROUP BY alert_name
        ORDER BY count DESC
        LIMIT 20
    """
    try:
        rows = ch.execute(query)
        policies: List[Dict[str, Any]] = []
        for name, _ in rows:
            policy = calculate_envelope_policy(name)
            policies.append(policy.dict())
        return {"policies": policies}
    except Exception as e:
        logger.error("Error listing policies: %s", e)
        raise HTTPException(status_code=500, detail=str(e))
