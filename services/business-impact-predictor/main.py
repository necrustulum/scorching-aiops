# =============================================================================
# ПУТЬ: services/business-impact-predictor/main.py
# =============================================================================

"""
Business Impact Predictor - Predicts revenue/SLA impact of incidents
Links technical incidents to business outcomes
"""
import logging
from datetime import datetime, timedelta
from typing import Dict, List, Optional
from dataclasses import dataclass
from enum import Enum

import pandas as pd
import numpy as np
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from prometheus_client import Counter, Histogram, generate_latest
import httpx

# ML libraries (Prophet imported lazily in train_models to avoid stan backend issues at startup)
from sklearn.linear_model import LinearRegression

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="Business Impact Predictor")

# Metrics
IMPACT_PREDICTIONS = Counter('business_impact_predictions_total', 'Number of impact predictions made')
REVENUE_LOSS_PREDICTED = Histogram('revenue_loss_predicted_usd', 'Predicted revenue loss in USD')
PREDICTION_DURATION = Histogram('prediction_duration_seconds', 'Time spent on prediction')

# Configuration
CLICKHOUSE_URL = "http://clickhouse.platform-clickhouse:8123"
GRAFANA_URL = "http://grafana.platform-observability:3000"

class ImpactSeverity(str, Enum):
    CRITICAL = "CRITICAL"  # >$10K/hour loss
    HIGH = "HIGH"          # $1K-10K/hour loss
    MEDIUM = "MEDIUM"      # $100-1K/hour loss
    LOW = "LOW"            # <$100/hour loss
    UNKNOWN = "UNKNOWN"

class BusinessMetric(str, Enum):
    REVENUE = "revenue"
    CONVERSION_RATE = "conversion_rate"
    ACTIVE_USERS = "active_users"
    TRANSACTION_COUNT = "transaction_count"
    SLA_COMPLIANCE = "sla_compliance"
    CUSTOMER_SATISFACTION = "customer_satisfaction"

@dataclass
class BusinessImpact:
    """Predicted business impact of an incident"""
    severity: ImpactSeverity
    estimated_loss_usd: float
    estimated_loss_per_minute: float
    affected_metric: BusinessMetric
    affected_users: int
    sla_breach_risk: float  # 0-1
    customer_churn_risk: float  # 0-1
    priority: int  # 1-5
    explanation: str

class IncidentInput(BaseModel):
    incident_id: str
    service: str
    severity: str
    affected_components: List[str]
    start_time: datetime
    estimated_duration_minutes: int = 15

class ServiceImpactModel:
    """ML models for predicting business impact of service incidents"""
    
    def __init__(self):
        # Prophet models are initialised lazily in train_models().
        # They are NOT used by predict_impact() which relies solely on
        # service_correlations — so we never touch the Stan backend at startup.
        self.revenue_model = None
        self.conversion_model = None
        self.models_trained = False
        
        # Historical correlation data (service -> business impact)
        # In production, this would be learned from data
        self.service_correlations = {
            'payment-service': {
                'metric': BusinessMetric.REVENUE,
                'impact_per_minute_usd': 5000,
                'affected_percentage': 0.7,
                'recovery_time_multiplier': 1.5  # impact continues after fix
            },
            'checkout-api': {
                'metric': BusinessMetric.CONVERSION_RATE,
                'impact_per_minute_percent': 0.02,  # -2% conversion
                'affected_percentage': 1.0,
                'recovery_time_multiplier': 1.2
            },
            'user-auth-service': {
                'metric': BusinessMetric.ACTIVE_USERS,
                'impact_per_minute_users': 500,
                'affected_percentage': 0.95,
                'recovery_time_multiplier': 1.3
            },
            'search-service': {
                'metric': BusinessMetric.CONVERSION_RATE,
                'impact_per_minute_percent': 0.01,
                'affected_percentage': 0.4,
                'recovery_time_multiplier': 1.1
            },
            'database-service': {
                'metric': BusinessMetric.REVENUE,
                'impact_per_minute_usd': 8000,
                'affected_percentage': 0.9,
                'recovery_time_multiplier': 2.0  # database issues cascade
            }
        }
    
    async def train_models(self, historical_data: pd.DataFrame):
        """Train Prophet models on historical business metrics"""
        from prophet import Prophet  # lazy import — Stan backend only needed here
        logger.info("Training business impact models...")

        # Revenue model
        if 'revenue' in historical_data.columns:
            self.revenue_model = Prophet(
                changepoint_prior_scale=0.05,
                seasonality_prior_scale=10.0
            )
            revenue_df = historical_data[['timestamp', 'revenue']].rename(
                columns={'timestamp': 'ds', 'revenue': 'y'}
            )
            self.revenue_model.fit(revenue_df)

        # Conversion rate model
        if 'conversion_rate' in historical_data.columns:
            self.conversion_model = Prophet()
            conversion_df = historical_data[['timestamp', 'conversion_rate']].rename(
                columns={'timestamp': 'ds', 'conversion_rate': 'y'}
            )
            self.conversion_model.fit(conversion_df)

        self.models_trained = True
        logger.info("Models trained successfully")
    
    async def fetch_baseline_metrics(self) -> Dict:
        """Fetch current baseline business metrics from Grafana"""
        async with httpx.AsyncClient() as client:
            try:
                # Query Grafana for business metrics
                # This is a placeholder - in production, query your actual metrics
                return {
                    'revenue_per_minute': 3000.0,
                    'baseline_conversion_rate': 0.15,
                    'active_users': 10000,
                    'average_order_value': 100.0,
                    'traffic_per_minute': 1000
                }
            except Exception as e:
                logger.error(f"Failed to fetch baseline metrics: {e}")
                # Return fallback values
                return {
                    'revenue_per_minute': 2000.0,
                    'baseline_conversion_rate': 0.12,
                    'active_users': 8000,
                    'average_order_value': 80.0,
                    'traffic_per_minute': 800
                }
    
    async def predict_impact(self, incident: IncidentInput) -> BusinessImpact:
        """Predict business impact of an incident"""
        
        service = incident.service
        duration = incident.estimated_duration_minutes
        
        # Get baseline metrics
        baseline = await self.fetch_baseline_metrics()
        
        # Check if we have correlation data for this service
        if service not in self.service_correlations:
            # Default to low impact for unknown services
            return BusinessImpact(
                severity=ImpactSeverity.LOW,
                estimated_loss_usd=100 * duration,
                estimated_loss_per_minute=100,
                affected_metric=BusinessMetric.REVENUE,
                affected_users=100,
                sla_breach_risk=0.1,
                customer_churn_risk=0.05,
                priority=4,
                explanation=f"Unknown service {service}. Using conservative impact estimate."
            )
        
        corr = self.service_correlations[service]
        
        # Calculate impact based on metric type
        if corr['metric'] == BusinessMetric.REVENUE:
            loss_per_minute = corr['impact_per_minute_usd'] * corr['affected_percentage']
            total_loss = loss_per_minute * duration * corr['recovery_time_multiplier']
            
            affected_users = int(
                (loss_per_minute / baseline['average_order_value']) * 
                corr['affected_percentage']
            )
            
            severity = self._calculate_severity(total_loss / duration)  # hourly rate
            
            return BusinessImpact(
                severity=severity,
                estimated_loss_usd=total_loss,
                estimated_loss_per_minute=loss_per_minute,
                affected_metric=BusinessMetric.REVENUE,
                affected_users=affected_users,
                sla_breach_risk=0.8 if severity == ImpactSeverity.CRITICAL else 0.4,
                customer_churn_risk=0.3 if severity == ImpactSeverity.CRITICAL else 0.1,
                priority=1 if severity == ImpactSeverity.CRITICAL else 2,
                explanation=f"{service} outage impacts {corr['affected_percentage']*100:.0f}% of transactions. "
                           f"Estimated loss: ${loss_per_minute:.0f}/minute for {duration} minutes = ${total_loss:,.0f} total."
            )
        
        elif corr['metric'] == BusinessMetric.CONVERSION_RATE:
            # Conversion rate impact
            baseline_conv = baseline['baseline_conversion_rate']
            conv_drop = corr['impact_per_minute_percent']
            new_conv = baseline_conv - conv_drop
            
            # Revenue loss = (traffic * baseline_conv * avg_order) - (traffic * new_conv * avg_order)
            traffic = baseline['traffic_per_minute']
            avg_order = baseline['average_order_value']
            
            loss_per_minute = (
                traffic * baseline_conv * avg_order -
                traffic * new_conv * avg_order
            ) * corr['affected_percentage']
            
            total_loss = loss_per_minute * duration * corr['recovery_time_multiplier']
            
            severity = self._calculate_severity(total_loss / duration * 60)  # hourly rate
            
            return BusinessImpact(
                severity=severity,
                estimated_loss_usd=total_loss,
                estimated_loss_per_minute=loss_per_minute,
                affected_metric=BusinessMetric.CONVERSION_RATE,
                affected_users=int(traffic * duration),
                sla_breach_risk=0.6 if severity in [ImpactSeverity.CRITICAL, ImpactSeverity.HIGH] else 0.2,
                customer_churn_risk=0.2,
                priority=2 if severity == ImpactSeverity.CRITICAL else 3,
                explanation=f"{service} degradation reduces conversion rate by {conv_drop*100:.1f}%. "
                           f"Estimated loss: ${loss_per_minute:.0f}/minute for {duration} minutes = ${total_loss:,.0f} total."
            )
        
        else:  # Active users or other metrics
            # Estimate user impact
            affected_users = corr.get('impact_per_minute_users', 100) * duration
            
            # Estimate revenue impact (assume some users = revenue)
            loss_per_minute = affected_users * 2  # $2 per affected user (rough estimate)
            total_loss = loss_per_minute * duration
            
            severity = self._calculate_severity(total_loss / duration * 60)
            
            return BusinessImpact(
                severity=severity,
                estimated_loss_usd=total_loss,
                estimated_loss_per_minute=loss_per_minute,
                affected_metric=corr['metric'],
                affected_users=int(affected_users),
                sla_breach_risk=0.5,
                customer_churn_risk=0.15,
                priority=3,
                explanation=f"{service} impacts {affected_users:.0f} users. Estimated loss: ${total_loss:,.0f}"
            )
    
    def _calculate_severity(self, loss_per_hour: float) -> ImpactSeverity:
        """Calculate severity based on hourly loss rate"""
        if loss_per_hour > 10000:
            return ImpactSeverity.CRITICAL
        elif loss_per_hour > 1000:
            return ImpactSeverity.HIGH
        elif loss_per_hour > 100:
            return ImpactSeverity.MEDIUM
        else:
            return ImpactSeverity.LOW

# Global model instance
impact_model = ServiceImpactModel()

@app.on_event("startup")
async def startup_event():
    """Initialize models on startup"""
    logger.info("Initializing Business Impact Predictor...")
    
    # In production, fetch and train on historical data
    # For now, skip training (using correlation data)
    logger.info("Using correlation-based predictions (ready)")

@app.post("/predict")
async def predict_impact(incident: IncidentInput):
    """Predict business impact of an incident"""
    
    with PREDICTION_DURATION.time():
        try:
            impact = await impact_model.predict_impact(incident)
            
            IMPACT_PREDICTIONS.inc()
            REVENUE_LOSS_PREDICTED.observe(impact.estimated_loss_usd)
            
            return {
                'incident_id': incident.incident_id,
                'service': incident.service,
                'business_impact': {
                    'severity': impact.severity.value,
                    'estimated_loss_usd': round(impact.estimated_loss_usd, 2),
                    'estimated_loss_per_minute': round(impact.estimated_loss_per_minute, 2),
                    'affected_metric': impact.affected_metric.value,
                    'affected_users': impact.affected_users,
                    'sla_breach_risk_percent': round(impact.sla_breach_risk * 100, 1),
                    'customer_churn_risk_percent': round(impact.customer_churn_risk * 100, 1),
                    'priority': impact.priority,
                    'explanation': impact.explanation
                },
                'recommendation': {
                    'escalate': impact.priority <= 2,
                    'notify_stakeholders': impact.severity in [ImpactSeverity.CRITICAL, ImpactSeverity.HIGH],
                    'sla_breach_imminent': impact.sla_breach_risk > 0.5,
                    'action': 'IMMEDIATE' if impact.severity == ImpactSeverity.CRITICAL else 'NORMAL'
                }
            }
            
        except Exception as e:
            logger.error(f"Prediction failed: {e}")
            raise HTTPException(status_code=500, detail=str(e))

@app.get("/correlations")
async def get_correlations():
    """Get service-to-business-impact correlations"""
    return {
        'correlations': impact_model.service_correlations,
        'models_trained': impact_model.models_trained
    }

@app.get("/health")
async def health():
    return {"status": "healthy", "models_ready": True}

@app.get("/metrics")
async def metrics():
    return generate_latest()

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8080)