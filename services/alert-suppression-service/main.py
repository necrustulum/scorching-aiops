#!/usr/bin/env python3
"""
Alert Suppression Service: adaptive alert noise suppression.
Uses historical alert frequency in ClickHouse to compute dynamic thresholds.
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


def ensure_tables():
    """Create alerts_history table if it doesn't exist."""
    try:
        ch.execute("""
            CREATE TABLE IF NOT EXISTS otel.alerts_history (
                alert_id String,
                alert_name String,
                severity String,
                timestamp DateTime64(3, 'UTC') DEFAULT now64(3),
                labels Map(String, String),
                namespace String DEFAULT 'default',
                suppressed Bool DEFAULT false
            ) ENGINE = MergeTree()
            PARTITION BY toYYYYMM(timestamp)
            ORDER BY (alert_name, timestamp)
            TTL toDateTime(timestamp) + INTERVAL 30 DAY
            SETTINGS index_granularity = 8192
        """)
        logger.info("Table otel.alerts_history ensured")
    except Exception as e:
        logger.warning("Could not ensure alerts_history table: %s", e)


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
    """Calculate dynamic suppression envelope from historical alert frequency."""
    try:
        query = f"""
            SELECT toStartOfHour(timestamp) as ts, COUNT(*) as count
            FROM otel.alerts_history
            WHERE alert_name = %(name)s
              AND timestamp >= now() - INTERVAL {lookback_days} DAY
            GROUP BY ts
            ORDER BY ts
        """
        rows = ch.execute(query, {"name": alert_name})
    except Exception as e:
        logger.warning("ClickHouse query failed for %s: %s", alert_name, e)
        rows = []

    if not rows:
        return SuppressionPolicy(
            alert_name=alert_name,
            window_hours=24,
            threshold_lower=0.0,
            threshold_upper=0.0,
            suppress=False,
        )

    df = pd.DataFrame(rows, columns=["ts", "count"])
    mean_count = float(df["count"].mean())
    std_count = float(df["count"].std()) if len(df) > 1 else 0.0

    lower = max(0.0, mean_count - 2 * std_count)
    upper = mean_count + 2 * std_count

    logger.info(
        "Policy for %s: mean=%.2f std=%.2f bounds=[%.2f, %.2f]",
        alert_name, mean_count, std_count, lower, upper,
    )

    return SuppressionPolicy(
        alert_name=alert_name,
        window_hours=24,
        threshold_lower=lower,
        threshold_upper=upper,
        suppress=True,
    )


@app.on_event("startup")
async def startup():
    ensure_tables()


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/api/suppression/evaluate")
def evaluate(event: AlertEvent):
    policy = calculate_envelope_policy(event.alert_name)

    # Record this alert in history
    try:
        ch.execute(
            "INSERT INTO otel.alerts_history (alert_id, alert_name, severity, timestamp, namespace) VALUES",
            [{
                "alert_id": event.alert_id,
                "alert_name": event.alert_name,
                "severity": event.severity,
                "timestamp": datetime.utcfromtimestamp(event.timestamp),
                "namespace": event.labels.get("namespace", "default"),
            }],
        )
    except Exception as e:
        logger.warning("Failed to record alert: %s", e)

    # Get current frequency
    try:
        rows = ch.execute(
            "SELECT COUNT(*) FROM otel.alerts_history WHERE alert_name = %(name)s AND timestamp >= now() - INTERVAL 24 HOUR",
            {"name": event.alert_name},
        )
        current = rows[0][0] if rows else 0
    except Exception as e:
        logger.warning("Error fetching count for %s: %s", event.alert_name, e)
        current = 0

    if policy.suppress and policy.threshold_lower <= current <= policy.threshold_upper:
        return {
            "action": "suppress",
            "reason": f"frequency {current} within [{policy.threshold_lower:.1f}, {policy.threshold_upper:.1f}]",
            "policy": policy.dict(),
        }

    return {
        "action": "allow",
        "reason": f"frequency {current} — no suppression policy or outside envelope",
        "policy": policy.dict(),
    }


@app.get("/api/suppression/policies")
def list_policies():
    try:
        rows = ch.execute("""
            SELECT alert_name, COUNT(*) as count
            FROM otel.alerts_history
            WHERE timestamp >= now() - INTERVAL 7 DAY
            GROUP BY alert_name
            ORDER BY count DESC
            LIMIT 20
        """)
        policies = [calculate_envelope_policy(name).dict() for name, _ in rows]
        return {"policies": policies}
    except Exception as e:
        logger.warning("Error listing policies: %s", e)
        return {"policies": []}
