# =============================================================================
# ПУТЬ: apps/agent/governance-agent/main.py
# =============================================================================

"""
Governance Agent - Monitors other agents for policy violations
Ensures compliance with GDPR, SOC2, and custom policies
"""
import asyncio
import logging
import re
from datetime import datetime
from typing import Dict, List, TypedDict, Annotated
import operator

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from prometheus_client import Counter, generate_latest
import httpx

# LangGraph for stateful multi-agent workflows
from langgraph.graph import StateGraph, START, END

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="Governance Agent")

# Metrics
POLICY_CHECKS = Counter('policy_checks_total', 'Number of policy checks performed')
POLICY_VIOLATIONS = Counter('policy_violations_total', 'Number of policy violations detected', ['severity'])
REMEDIATION_BLOCKED = Counter('remediation_blocked_total', 'Number of remediation actions blocked')

# Policy definitions
class PolicyViolation:
    def __init__(self, policy: str, violation: str, severity: str, recommendation: str):
        self.policy = policy
        self.violation = violation
        self.severity = severity  # CRITICAL, HIGH, MEDIUM, LOW
        self.recommendation = recommendation

class GovernanceState(TypedDict):
    """State for governance workflow"""
    remediation_plan: str
    service: str
    requester: str
    policy_violations: Annotated[List[Dict], operator.add]
    compliance_results: Dict
    blast_radius_score: float
    approved: bool
    rejection_reason: str

class RemediationInput(BaseModel):
    plan_id: str
    service: str
    remediation_plan: str
    requester: str = "aiops-system"
    severity: str = "MEDIUM"

# =============================================================================
# POLICY CHECKERS
# =============================================================================

def check_gdpr_compliance(state: GovernanceState) -> Dict:
    """Check GDPR compliance for remediation actions"""
    logger.info(f"Checking GDPR compliance for {state['service']}")
    
    plan = state["remediation_plan"].lower()
    violations = []
    
    # Check for data deletion without proper audit
    if any(keyword in plan for keyword in ["delete from users", "drop table", "truncate"]):
        if "audit" not in plan and "log" not in plan:
            violations.append({
                "policy": "GDPR Article 17 - Right to Erasure",
                "violation": "Data deletion without proper audit trail",
                "severity": "CRITICAL",
                "recommendation": "Add audit logging before deletion: INSERT INTO audit_log ..."
            })
    
    # Check for data export without encryption
    if any(keyword in plan for keyword in ["export", "backup", "dump"]):
        if "encrypt" not in plan and "tls" not in plan and "ssl" not in plan:
            violations.append({
                "policy": "GDPR Article 32 - Security of Processing",
                "violation": "Data transfer without encryption",
                "severity": "HIGH",
                "recommendation": "Add encryption: pg_dump ... | openssl enc -aes-256-cbc"
            })
    
    # Check for PII access logging
    if "select" in plan and any(table in plan for table in ["users", "customers", "profiles"]):
        if "where" not in plan:
            violations.append({
                "policy": "GDPR Article 5 - Data Minimization",
                "violation": "Unbounded SELECT on PII table without WHERE clause",
                "severity": "MEDIUM",
                "recommendation": "Add WHERE clause to limit data access"
            })
    
    POLICY_CHECKS.inc()
    for v in violations:
        POLICY_VIOLATIONS.labels(severity=v["severity"]).inc()
    
    return {"policy_violations": violations}

def check_soc2_compliance(state: GovernanceState) -> Dict:
    """Check SOC2 compliance requirements"""
    logger.info(f"Checking SOC2 compliance for {state['service']}")
    
    plan = state["remediation_plan"].lower()
    violations = []
    
    # Check for change management (need approval for prod changes)
    if state["service"].endswith("-prod") or "production" in state["service"]:
        if "approved" not in plan and state.get("requester") == "aiops-system":
            violations.append({
                "policy": "SOC2 CC6.1 - Change Management",
                "violation": "Production change without human approval",
                "severity": "CRITICAL",
                "recommendation": "Require human approval for production changes"
            })
    
    # Check for backup before destructive operations
    if any(keyword in plan for keyword in ["drop", "delete", "truncate", "alter table"]):
        if "backup" not in plan:
            violations.append({
                "policy": "SOC2 CC7.2 - System Operations",
                "violation": "Destructive operation without backup",
                "severity": "HIGH",
                "recommendation": "Create backup before operation: pg_dump ..."
            })
    
    POLICY_CHECKS.inc()
    for v in violations:
        POLICY_VIOLATIONS.labels(severity=v["severity"]).inc()
    
    return {"policy_violations": violations}

def check_blast_radius(state: GovernanceState) -> Dict:
    """Check potential blast radius of remediation"""
    logger.info(f"Checking blast radius for {state['service']}")
    
    plan = state["remediation_plan"].lower()
    violations = []
    blast_score = 0.0
    
    # Dangerous patterns with increasing blast radius
    dangerous_patterns = [
        (r"drop\s+table", "CRITICAL", 1.0, "Complete data loss"),
        (r"delete\s+from\s+\w+\s+where\s+1\s*=\s*1", "CRITICAL", 1.0, "Delete all rows"),
        (r"rm\s+-rf\s+/", "CRITICAL", 1.0, "Delete entire filesystem"),
        (r"kubectl\s+delete\s+namespace\s+kube-system", "CRITICAL", 1.0, "Delete critical K8s namespace"),
        (r"shutdown|reboot", "HIGH", 0.8, "System shutdown"),
        (r"drop\s+database", "HIGH", 0.9, "Complete database deletion"),
        (r"alter\s+table.*drop\s+column", "MEDIUM", 0.6, "Schema change - column deletion"),
        (r"update\s+\w+\s+set.*where\s+1\s*=\s*1", "MEDIUM", 0.7, "Update all rows"),
    ]
    
    for pattern, severity, score, description in dangerous_patterns:
        if re.search(pattern, plan):
            blast_score = max(blast_score, score)
            violations.append({
                "policy": "Blast Radius Limit",
                "violation": f"Dangerous operation detected: {description}",
                "severity": severity,
                "recommendation": "Review and scope down the operation or require manual approval"
            })
    
    # Check for namespace/cluster-wide operations
    if any(keyword in plan for keyword in ["--all-namespaces", "cluster-wide", "global"]):
        blast_score = max(blast_score, 0.8)
        violations.append({
            "policy": "Blast Radius Limit",
            "violation": "Cluster-wide operation affects all namespaces",
            "severity": "HIGH",
            "recommendation": "Scope to specific namespace: kubectl ... -n <namespace>"
        })
    
    POLICY_CHECKS.inc()
    for v in violations:
        POLICY_VIOLATIONS.labels(severity=v["severity"]).inc()
    
    return {
        "policy_violations": violations,
        "blast_radius_score": blast_score
    }

def check_security_best_practices(state: GovernanceState) -> Dict:
    """Check security best practices"""
    logger.info(f"Checking security best practices for {state['service']}")
    
    plan = state["remediation_plan"].lower()
    violations = []
    
    # Check for hardcoded credentials
    if any(keyword in plan for keyword in ["password=", "api_key=", "secret=", "token="]):
        # Look for actual values (not env vars)
        if not any(env in plan for env in ["$password", "${password}", "env.password"]):
            violations.append({
                "policy": "Security Best Practice - No Hardcoded Secrets",
                "violation": "Hardcoded credentials detected in plan",
                "severity": "CRITICAL",
                "recommendation": "Use environment variables or secrets manager"
            })
    
    # Check for running as root
    if "user: root" in plan or "runasuser: 0" in plan:
        violations.append({
            "policy": "Security Best Practice - Non-Root Containers",
            "violation": "Container running as root user",
            "severity": "HIGH",
            "recommendation": "Use non-root user: runAsUser: 1000"
        })
    
    # Check for privileged mode
    if "privileged: true" in plan:
        violations.append({
            "policy": "Security Best Practice - No Privileged Containers",
            "violation": "Privileged container detected",
            "severity": "HIGH",
            "recommendation": "Remove privileged: true and use specific capabilities"
        })
    
    POLICY_CHECKS.inc()
    for v in violations:
        POLICY_VIOLATIONS.labels(severity=v["severity"]).inc()
    
    return {"policy_violations": violations}

def make_decision(state: GovernanceState) -> Dict:
    """Make final approval decision based on all checks"""
    logger.info(f"Making governance decision for {state['service']}")
    
    violations = state.get("policy_violations", [])
    blast_score = state.get("blast_radius_score", 0.0)
    
    # Count violations by severity
    critical_count = sum(1 for v in violations if v["severity"] == "CRITICAL")
    high_count = sum(1 for v in violations if v["severity"] == "HIGH")
    
    # Decision logic
    if critical_count > 0:
        REMEDIATION_BLOCKED.inc()
        return {
            "approved": False,
            "rejection_reason": f"{critical_count} CRITICAL policy violation(s) detected. "
                               f"Review required before execution."
        }
    
    if high_count > 2 or blast_score > 0.7:
        REMEDIATION_BLOCKED.inc()
        return {
            "approved": False,
            "rejection_reason": f"{high_count} HIGH severity violation(s) or high blast radius ({blast_score:.0%}). "
                               f"Manual approval required."
        }
    
    # Approved with warnings
    return {
        "approved": True,
        "rejection_reason": ""
    }

# =============================================================================
# LANGGRAPH WORKFLOW
# =============================================================================

def create_governance_workflow():
    """Create LangGraph workflow for governance checks"""
    
    workflow = StateGraph(GovernanceState)
    
    # Add nodes
    workflow.add_node("gdpr_check", check_gdpr_compliance)
    workflow.add_node("soc2_check", check_soc2_compliance)
    workflow.add_node("blast_radius_check", check_blast_radius)
    workflow.add_node("security_check", check_security_best_practices)
    workflow.add_node("decision", make_decision)
    
    # Define flow
    workflow.add_edge(START, "gdpr_check")
    workflow.add_edge("gdpr_check", "soc2_check")
    workflow.add_edge("soc2_check", "blast_radius_check")
    workflow.add_edge("blast_radius_check", "security_check")
    workflow.add_edge("security_check", "decision")
    workflow.add_edge("decision", END)
    
    return workflow.compile()

# Global workflow instance
governance_workflow = create_governance_workflow()

# =============================================================================
# API ENDPOINTS
# =============================================================================

@app.post("/review")
async def review_remediation(remediation: RemediationInput):
    """Review a remediation plan for policy compliance"""
    
    logger.info(f"Reviewing remediation plan {remediation.plan_id} for {remediation.service}")
    
    try:
        # Initialize state
        initial_state = {
            "remediation_plan": remediation.remediation_plan,
            "service": remediation.service,
            "requester": remediation.requester,
            "policy_violations": [],
            "compliance_results": {},
            "blast_radius_score": 0.0,
            "approved": False,
            "rejection_reason": ""
        }
        
        # Run workflow
        result = governance_workflow.invoke(initial_state)
        
        # Format response
        response = {
            "plan_id": remediation.plan_id,
            "service": remediation.service,
            "approved": result["approved"],
            "policy_violations": result["policy_violations"],
            "blast_radius_score": result.get("blast_radius_score", 0.0),
            "rejection_reason": result.get("rejection_reason", ""),
            "recommendations": [
                v["recommendation"] for v in result["policy_violations"]
                if v.get("recommendation")
            ]
        }
        
        if not result["approved"]:
            logger.warning(f"Remediation REJECTED for {remediation.service}: {result['rejection_reason']}")
        else:
            logger.info(f"Remediation APPROVED for {remediation.service}")
        
        return response
        
    except Exception as e:
        logger.error(f"Governance review failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/policies")
async def list_policies():
    """List all enforced policies"""
    return {
        "policies": [
            {
                "category": "GDPR",
                "policies": [
                    "Article 17 - Right to Erasure (audit trail required)",
                    "Article 32 - Security of Processing (encryption required)",
                    "Article 5 - Data Minimization (bounded queries)"
                ]
            },
            {
                "category": "SOC2",
                "policies": [
                    "CC6.1 - Change Management (approval for prod)",
                    "CC7.2 - System Operations (backup before destructive ops)"
                ]
            },
            {
                "category": "Security",
                "policies": [
                    "No hardcoded secrets",
                    "No root containers",
                    "No privileged containers"
                ]
            },
            {
                "category": "Blast Radius",
                "policies": [
                    "No cluster-wide destructive operations",
                    "No complete table/database drops",
                    "Scoped operations preferred"
                ]
            }
        ]
    }

@app.get("/health")
async def health():
    return {"status": "healthy", "workflow": "ready"}

@app.get("/metrics")
async def metrics():
    return generate_latest()

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8080)
