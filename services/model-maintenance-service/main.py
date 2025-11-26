#!/usr/bin/env python3
"""
Model Maintenance Service: мониторинг дрейфа и перекалибровка порогов аномалий.
Использует KS-тест между эталонным и текущим периодами и пересчитанный percentile-порог.
"""
import os
import logging
from datetime import datetime, timedelta

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from clickhouse_driver import Client as CHClient
import numpy as np
from scipy.stats import ks_2samp

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="Model Maintenance Service")

CH_HOST = os.getenv("CLICKHOUSE_HOST", "clickhouse.platform-clickhouse.svc.cluster.local")
CH_PORT = int(os.getenv("CLICKHOUSE_PORT", "9000"))
CH_DB = os.getenv("CLICKHOUSE_DB", "otel")

ch = CHClient(host=CH_HOST, port=CH_PORT, database=CH_DB)


class DriftReport(BaseModel):
    metric_name: str
    drift_detected: bool
    ks_statistic: float
    p_value: float
    reference_period: str
    current_period: str
    recommendation: str


class RecalibrationResult(BaseModel):
    metric_name: str
    old_threshold: float
    new_threshold: float
    recalibrated: bool
    timestamp: str


def detect_drift(metric_name: str, reference_days: int = 7, current_days: int = 1) -> DriftReport:
    ref_start = datetime.utcnow() - timedelta(days=reference_days + current_days)
    ref_end = datetime.utcnow() - timedelta(days=current_days)
    cur_start = ref_end
    cur_end = datetime.utcnow()

    q = """
        SELECT value
        FROM otel.metrics
        WHERE metric_name = %(name)s
          AND timestamp >= %(start)s
          AND timestamp < %(end)s
    """
    ref_rows = ch.execute(q, {"name": metric_name, "start": ref_start, "end": ref_end})
    cur_rows = ch.execute(q, {"name": metric_name, "start": cur_start, "end": cur_end})

    if not ref_rows or not cur_rows:
        return DriftReport(
            metric_name=metric_name,
            drift_detected=False,
            ks_statistic=0.0,
            p_value=1.0,
            reference_period=f"{ref_start.isoformat()} - {ref_end.isoformat()}",
            current_period=f"{cur_start.isoformat()} - {cur_end.isoformat()}",
            recommendation="Insufficient data for drift detection",
        )

    ref_vals = [r[0] for r in ref_rows]
    cur_vals = [r[0] for r in cur_rows]

    ks_stat, p_val = ks_2samp(ref_vals, cur_vals)
    drift = p_val < 0.05
    rec = "Recalibrate thresholds and/or retrain anomaly model" if drift else "No drift detected"

    logger.info(
        "Drift check for %s: KS=%.4f p=%.4f drift=%s", metric_name, ks_stat, p_val, drift
    )

    return DriftReport(
        metric_name=metric_name,
        drift_detected=drift,
        ks_statistic=ks_stat,
        p_value=p_val,
        reference_period=f"{ref_start.isoformat()} - {ref_end.isoformat()}",
        current_period=f"{cur_start.isoformat()} - {cur_end.isoformat()}",
        recommendation=rec,
    )


def recalibrate_threshold(metric_name: str, percentile: float = 95.0) -> RecalibrationResult:
    lookback = datetime.utcnow() - timedelta(days=7)
    q = """
        SELECT value
        FROM otel.metrics
        WHERE metric_name = %(name)s
          AND timestamp >= %(start)s
    """
    rows = ch.execute(q, {"name": metric_name, "start": lookback})
    if not rows:
        return RecalibrationResult(
            metric_name=metric_name,
            old_threshold=0.0,
            new_threshold=0.0,
            recalibrated=False,
            timestamp=datetime.utcnow().isoformat(),
        )

    values = [r[0] for r in rows]
    old_thr = float(np.percentile(values, 90.0))
    new_thr = float(np.percentile(values, percentile))

    insert_q = """
        INSERT INTO otel.model_thresholds (metric_name, threshold, percentile, updated_at)
        VALUES (%(name)s, %(thr)s, %(p)s, %(ts)s)
    """
    ch.execute(
        insert_q,
        {
            "name": metric_name,
            "thr": new_thr,
            "p": percentile,
            "ts": datetime.utcnow(),
        },
    )
    logger.info("Recalibrated %s: old=%.2f new=%.2f", metric_name, old_thr, new_thr)

    return RecalibrationResult(
        metric_name=metric_name,
        old_threshold=old_thr,
        new_threshold=new_thr,
        recalibrated=True,
        timestamp=datetime.utcnow().isoformat(),
    )


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/api/maintenance/drift/{metric_name}")
def api_drift(metric_name: str, reference_days: int = 7, current_days: int = 1):
    try:
        return detect_drift(metric_name, reference_days, current_days).model_dump()
    except Exception as e:
        logger.error("Drift API error: %s", e)
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/maintenance/recalibrate/{metric_name}")
def api_recalibrate(metric_name: str, percentile: float = 95.0):
    try:
        return recalibrate_threshold(metric_name, percentile).model_dump()
    except Exception as e:
        logger.error("Recalibrate API error: %s", e)
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/maintenance/scan")
def api_scan():
    q = """
        SELECT DISTINCT metric_name
        FROM otel.metrics
        WHERE timestamp >= now() - INTERVAL 7 DAY
    """
    try:
        rows = ch.execute(q)
        results = []
        for (name,) in rows:
            drift = detect_drift(name)
            if drift.drift_detected:
                recal = recalibrate_threshold(name)
                results.append({"metric": name, "drift": drift.model_dump(), "recalibration": recal.model_dump()})
            else:
                results.append({"metric": name, "drift": drift.model_dump(), "recalibration": None})
        return {"metrics": results}
    except Exception as e:
        logger.error("Scan API error: %s", e)
        raise HTTPException(status_code=500, detail=str(e))
