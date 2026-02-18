# =============================================================================
# ПУТЬ: services/neuro-symbolic-reasoner/main.py
# =============================================================================

"""
Neuro-Symbolic Reasoner - Combines neural (LLM) and symbolic (rules) reasoning
Understands WHY anomalies occur, not just WHAT happened
"""
import logging
from datetime import datetime, timedelta
from typing import Dict, List, Optional, Tuple
from dataclasses import dataclass
from enum import Enum

import pandas as pd
import numpy as np
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from prometheus_client import Counter, Histogram, generate_latest
import httpx

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="Neuro-Symbolic Reasoner")

# Metrics
REASONING_REQUESTS = Counter('reasoning_requests_total', 'Total reasoning requests')
WHY_EXPLANATIONS = Counter('why_explanations_total', 'Number of WHY explanations generated', ['category'])
REASONING_DURATION = Histogram('reasoning_duration_seconds', 'Time spent on reasoning')

# Configuration
CLICKHOUSE_URL = "http://clickhouse.platform-clickhouse:8123"
LLM_ROUTER_URL = "http://llm-router.platform-ml:8080"

class AnomalyType(str, Enum):
    LATENCY_SPIKE = "latency_spike"
    ERROR_RATE = "error_rate"
    RESOURCE_EXHAUSTION = "resource_exhaustion"
    THROUGHPUT_DROP = "throughput_drop"
    UNAVAILABLE = "unavailable"

class CauseCategory(str, Enum):
    """Categories of root causes"""
    RESOURCE_CONTENTION = "resource_contention"        # CPU/memory competition
    CASCADING_FAILURE = "cascading_failure"            # Upstream failure propagation
    CONFIGURATION_ERROR = "configuration_error"        # Misconfiguration
    CAPACITY_LIMIT = "capacity_limit"                  # Hit resource limits
    EXTERNAL_DEPENDENCY = "external_dependency"        # External service issue
    CODE_BUG = "code_bug"                             # Application bug
    INFRASTRUCTURE = "infrastructure"                  # Infrastructure issue
    UNKNOWN = "unknown"

@dataclass
class SymbolicRule:
    """Rule-based reasoning rule"""
    condition: callable
    cause_category: CauseCategory
    explanation_template: str
    confidence: float

@dataclass
class ReasoningResult:
    """Result of neuro-symbolic reasoning"""
    anomaly_type: AnomalyType
    why_explanation: str
    cause_category: CauseCategory
    confidence: float
    supporting_evidence: List[str]
    symbolic_rules_matched: List[str]
    neural_reasoning: Optional[str]

class AnomalyInput(BaseModel):
    incident_id: str
    service: str
    anomaly_type: AnomalyType
    metrics: Dict  # e.g., {"latency_p99": 5000, "cpu_usage": 95}
    time_window_minutes: int = 30

class SymbolicReasoner:
    """Rule-based symbolic reasoning system"""
    
    def __init__(self):
        self.rules = self._build_rule_base()
    
    def _build_rule_base(self) -> List[SymbolicRule]:
        """Build symbolic rule base"""
        return [
            # Resource Contention Rules
            SymbolicRule(
                condition=lambda m: m.get('cpu_usage', 0) > 90 and m.get('latency_p99', 0) > 1000,
                cause_category=CauseCategory.RESOURCE_CONTENTION,
                explanation_template="High CPU usage ({cpu_usage}%) is causing thread starvation, "
                                   "leading to increased latency ({latency_p99}ms). "
                                   "Multiple processes are competing for CPU time.",
                confidence=0.9
            ),
            SymbolicRule(
                condition=lambda m: m.get('memory_usage', 0) > 85 and m.get('gc_time', 0) > 1000,
                cause_category=CauseCategory.RESOURCE_CONTENTION,
                explanation_template="High memory usage ({memory_usage}%) is triggering excessive "
                                   "garbage collection ({gc_time}ms), which blocks application threads. "
                                   "This is a classic memory pressure symptom.",
                confidence=0.85
            ),
            
            # Cascading Failure Rules
            SymbolicRule(
                condition=lambda m: m.get('upstream_error_rate', 0) > 10 and m.get('error_rate', 0) > 5,
                cause_category=CauseCategory.CASCADING_FAILURE,
                explanation_template="Upstream service has {upstream_error_rate}% error rate, "
                                   "which cascaded to this service ({error_rate}% errors). "
                                   "This is a dependency failure propagation.",
                confidence=0.95
            ),
            SymbolicRule(
                condition=lambda m: m.get('connection_pool_exhausted', False) and m.get('upstream_latency', 0) > 3000,
                cause_category=CauseCategory.CASCADING_FAILURE,
                explanation_template="Upstream service is slow ({upstream_latency}ms), "
                                   "exhausting connection pools. Requests are waiting for connections. "
                                   "This is upstream latency propagation.",
                confidence=0.9
            ),
            
            # Capacity Limit Rules
            SymbolicRule(
                condition=lambda m: m.get('requests_per_second', 0) > m.get('max_throughput', float('inf')) * 0.95,
                cause_category=CauseCategory.CAPACITY_LIMIT,
                explanation_template="Request rate ({requests_per_second} req/s) is near capacity limit "
                                   "({max_throughput} req/s). Service is saturated. "
                                   "This is a capacity ceiling issue.",
                confidence=0.95
            ),
            SymbolicRule(
                condition=lambda m: m.get('disk_usage', 0) > 95,
                cause_category=CauseCategory.CAPACITY_LIMIT,
                explanation_template="Disk is nearly full ({disk_usage}%), causing write failures "
                                   "and degraded performance. This is a storage capacity issue.",
                confidence=1.0
            ),
            
            # Configuration Error Rules
            SymbolicRule(
                condition=lambda m: m.get('config_changed_recently', False) and m.get('error_rate', 0) > 20,
                cause_category=CauseCategory.CONFIGURATION_ERROR,
                explanation_template="Configuration was changed recently and error rate spiked to "
                                   "{error_rate}%. This strongly suggests configuration error. "
                                   "Recent changes often introduce misconfigurations.",
                confidence=0.85
            ),
            
            # External Dependency Rules
            SymbolicRule(
                condition=lambda m: m.get('database_connection_timeouts', 0) > 10,
                cause_category=CauseCategory.EXTERNAL_DEPENDENCY,
                explanation_template="Database connection timeouts ({database_connection_timeouts}) "
                                   "indicate database is unreachable or overloaded. "
                                   "This is an external dependency failure.",
                confidence=0.9
            ),
            
            # Code Bug Rules
            SymbolicRule(
                condition=lambda m: m.get('null_pointer_exceptions', 0) > 5 and m.get('deployment_recent', False),
                cause_category=CauseCategory.CODE_BUG,
                explanation_template="NullPointerExceptions ({null_pointer_exceptions}) appeared "
                                   "after recent deployment. This is a newly introduced code bug. "
                                   "Immediate rollback recommended.",
                confidence=0.95
            )
        ]
    
    def reason(self, metrics: Dict) -> Tuple[Optional[CauseCategory], Optional[str], List[str], float]:
        """Apply symbolic rules to determine cause"""
        
        matched_rules = []
        best_confidence = 0.0
        best_category = None
        best_explanation = None
        
        for rule in self.rules:
            try:
                if rule.condition(metrics):
                    # Format explanation with actual metric values
                    explanation = rule.explanation_template.format(**metrics)
                    
                    matched_rules.append(rule.cause_category.value)
                    
                    if rule.confidence > best_confidence:
                        best_confidence = rule.confidence
                        best_category = rule.cause_category
                        best_explanation = explanation
            except Exception as e:
                # Rule condition failed (e.g., missing metric)
                continue
        
        return best_category, best_explanation, matched_rules, best_confidence

class NeuralReasoner:
    """LLM-based neural reasoning"""
    
    async def reason(
        self,
        service: str,
        anomaly_type: AnomalyType,
        metrics: Dict,
        symbolic_result: Optional[str] = None
    ) -> Tuple[str, CauseCategory]:
        """Use LLM to provide deep reasoning about WHY"""
        
        # Build prompt for LLM
        metrics_str = "\n".join([f"- {k}: {v}" for k, v in metrics.items()])
        
        prompt = f"""You are an expert SRE analyzing a production incident. Explain WHY this anomaly occurred.

Service: {service}
Anomaly Type: {anomaly_type.value}

Observed Metrics:
{metrics_str}

{f"Symbolic Reasoning suggests: {symbolic_result}" if symbolic_result else ""}

Provide a detailed explanation of:
1. The root cause (WHY it happened, not just WHAT happened)
2. The causal chain (how it propagated)
3. Why this specific pattern of metrics indicates this cause

Be technical and precise. Focus on causality, not just correlation."""

        try:
            # Call LLM Router
            async with httpx.AsyncClient() as client:
                response = await client.post(
                    f"{LLM_ROUTER_URL}/complete",
                    json={
                        "task": prompt,
                        "max_tokens": 1000
                    },
                    timeout=30.0
                )
                
                if response.status_code == 200:
                    result = response.json()
                    explanation = result["response"]
                    
                    # Extract cause category from LLM response
                    category = self._extract_category(explanation)
                    
                    return explanation, category
                else:
                    logger.error(f"LLM Router failed: {response.text}")
                    return "LLM reasoning unavailable", CauseCategory.UNKNOWN
                    
        except Exception as e:
            logger.error(f"Neural reasoning failed: {e}")
            return f"Neural reasoning error: {str(e)}", CauseCategory.UNKNOWN
    
    def _extract_category(self, explanation: str) -> CauseCategory:
        """Extract cause category from LLM explanation"""
        explanation_lower = explanation.lower()
        
        # Simple keyword matching
        if any(kw in explanation_lower for kw in ["resource", "cpu", "memory", "contention"]):
            return CauseCategory.RESOURCE_CONTENTION
        elif any(kw in explanation_lower for kw in ["cascade", "propagat", "upstream"]):
            return CauseCategory.CASCADING_FAILURE
        elif any(kw in explanation_lower for kw in ["config", "misconfigur"]):
            return CauseCategory.CONFIGURATION_ERROR
        elif any(kw in explanation_lower for kw in ["capacity", "limit", "saturat"]):
            return CauseCategory.CAPACITY_LIMIT
        elif any(kw in explanation_lower for kw in ["external", "dependency", "database"]):
            return CauseCategory.EXTERNAL_DEPENDENCY
        elif any(kw in explanation_lower for kw in ["bug", "code", "exception"]):
            return CauseCategory.CODE_BUG
        else:
            return CauseCategory.UNKNOWN

class NeuroSymbolicReasoner:
    """Combines symbolic and neural reasoning"""
    
    def __init__(self):
        self.symbolic = SymbolicReasoner()
        self.neural = NeuralReasoner()
    
    async def reason(self, anomaly: AnomalyInput) -> ReasoningResult:
        """Perform neuro-symbolic reasoning"""
        
        # Step 1: Symbolic reasoning (fast, rule-based)
        symbolic_category, symbolic_explanation, matched_rules, symbolic_confidence = \
            self.symbolic.reason(anomaly.metrics)
        
        evidence = []
        
        if symbolic_category:
            evidence.append(f"Symbolic rules matched: {', '.join(matched_rules)}")
            evidence.append(f"Symbolic confidence: {symbolic_confidence:.0%}")
        
        # Step 2: Neural reasoning (deep, context-aware)
        neural_explanation, neural_category = await self.neural.reason(
            service=anomaly.service,
            anomaly_type=anomaly.anomaly_type,
            metrics=anomaly.metrics,
            symbolic_result=symbolic_explanation
        )
        
        evidence.append("Neural reasoning: LLM provided detailed causal analysis")
        
        # Step 3: Combine results
        # If symbolic and neural agree, high confidence
        # If they disagree, use symbolic (more reliable for known patterns)
        
        if symbolic_category and neural_category == symbolic_category:
            final_category = symbolic_category
            final_confidence = min(symbolic_confidence + 0.05, 1.0)  # boost confidence
            final_explanation = f"**Symbolic Analysis:** {symbolic_explanation}\n\n" \
                              f"**Neural Analysis (LLM):** {neural_explanation}\n\n" \
                              f"Both reasoning systems agree on {final_category.value}."
        elif symbolic_category:
            final_category = symbolic_category
            final_confidence = symbolic_confidence
            final_explanation = f"**Symbolic Analysis:** {symbolic_explanation}\n\n" \
                              f"**Neural Analysis (LLM):** {neural_explanation}"
        else:
            # No symbolic match, rely on neural
            final_category = neural_category
            final_confidence = 0.6  # lower confidence without symbolic validation
            final_explanation = f"**Neural Analysis (LLM):** {neural_explanation}\n\n" \
                              f"No matching symbolic rules. Relying on neural reasoning."
        
        WHY_EXPLANATIONS.labels(category=final_category.value).inc()
        
        return ReasoningResult(
            anomaly_type=anomaly.anomaly_type,
            why_explanation=final_explanation,
            cause_category=final_category,
            confidence=final_confidence,
            supporting_evidence=evidence,
            symbolic_rules_matched=matched_rules,
            neural_reasoning=neural_explanation
        )

# Global reasoner instance
reasoner = NeuroSymbolicReasoner()

@app.post("/reason")
async def reason_anomaly(anomaly: AnomalyInput):
    """Perform neuro-symbolic reasoning on an anomaly"""
    
    with REASONING_DURATION.time():
        try:
            REASONING_REQUESTS.inc()
            
            result = await reasoner.reason(anomaly)
            
            return {
                "incident_id": anomaly.incident_id,
                "service": anomaly.service,
                "anomaly_type": anomaly.anomaly_type.value,
                "reasoning": {
                    "why_explanation": result.why_explanation,
                    "cause_category": result.cause_category.value,
                    "confidence": round(result.confidence, 2),
                    "supporting_evidence": result.supporting_evidence
                },
                "methods_used": {
                    "symbolic_rules_matched": result.symbolic_rules_matched,
                    "neural_reasoning_used": result.neural_reasoning is not None
                }
            }
            
        except Exception as e:
            logger.error(f"Reasoning failed: {e}")
            raise HTTPException(status_code=500, detail=str(e))

@app.get("/rules")
async def list_rules():
    """List all symbolic reasoning rules"""
    return {
        "rules": [
            {
                "cause_category": rule.cause_category.value,
                "explanation_template": rule.explanation_template,
                "confidence": rule.confidence
            }
            for rule in reasoner.symbolic.rules
        ]
    }

@app.get("/health")
async def health():
    return {"status": "healthy", "rules_loaded": len(reasoner.symbolic.rules)}

@app.get("/metrics")
async def metrics():
    return generate_latest()

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8080)
