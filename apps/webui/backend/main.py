from fastapi import FastAPI, HTTPException, Depends, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from neo4j import GraphDatabase
from typing import List, Dict, Optional, Any
import os
import json
import logging
from datetime import datetime, timedelta
from pydantic import BaseModel
import asyncio

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(
    title="AIOps Platform API",
    version="2.0.0",
    description="Root Cause Analysis and Autonomous Remediation Platform"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

class Neo4jConnection:
    def __init__(self):
        self.driver = GraphDatabase.driver(
            os.getenv("NEO4J_URI", "bolt://neo4j.platform-neo4j.svc:7687"),
            auth=(
                os.getenv("NEO4J_USER", "neo4j"),
                os.getenv("NEO4J_PASSWORD", "password")
            )
        )
    
    def get_session(self):
        return self.driver.session()

neo4j_conn = Neo4jConnection()

# Pydantic модели
class IncidentBase(BaseModel):
    type: str
    confidence: float
    description: str
    severity: str
    status: str

class IncidentCreate(IncidentBase):
    root_cause_service: Optional[str] = None
    affected_services: List[str] = []

class RemediationRequest(BaseModel):
    playbook: str
    parameters: Optional[Dict[str, Any]] = {}

class RCARequest(BaseModel):
    incident_id: str
    depth: Optional[int] = 3

@app.get("/")
async def root():
    return {
        "message": "AIOps Platform API", 
        "version": "2.0.0",
        "features": ["RCA Analysis", "Autonomous Remediation", "eBPF Correlation"]
    }

@app.get("/api/health")
async def health():
    try:
        with neo4j_conn.get_session() as session:
            result = session.run("RETURN 1 as test")
            db_healthy = result.single() is not None
    except Exception as e:
        db_healthy = False
        logger.error(f"Neo4j health check failed: {e}")
    
    return {
        "status": "healthy" if db_healthy else "degraded",
        "timestamp": datetime.now().isoformat(),
        "database": "connected" if db_healthy else "disconnected"
    }

@app.get("/api/incidents")
async def get_incidents(
    limit: int = 50,
    status: Optional[str] = None,
    severity: Optional[str] = None
):
    """Get incidents with optional filtering"""
    try:
        with neo4j_conn.get_session() as session:
            query = """
            MATCH (rca:RCAFinding)
            WHERE ($status IS NULL OR rca.status = $status)
              AND ($severity IS NULL OR rca.severity = $severity)
            OPTIONAL MATCH (rca)-[:ROOT_CAUSE]->(cause)
            OPTIONAL MATCH (rca)-[:AFFECTS]->(affected)
            RETURN rca, 
                   cause,
                   collect(DISTINCT affected) as affected_services,
                   [(rca)-[:ROOT_CAUSE]->(cause) | properties(cause)] as root_causes
            ORDER BY rca.timestamp DESC
            LIMIT $limit
            """
            
            result = session.run(query, {
                "limit": limit,
                "status": status,
                "severity": severity
            })
            
            incidents = []
            for record in result:
                rca = record["rca"]
                cause = record["cause"]
                affected_services = record["affected_services"]
                root_causes = record["root_causes"]
                
                # Convert Neo4j datetime to string
                timestamp = rca.get("timestamp")
                if hasattr(timestamp, 'iso_format'):
                    timestamp_str = timestamp.iso_format()
                else:
                    timestamp_str = str(timestamp)
                
                incident = {
                    "id": rca.get("id"),
                    "type": rca.get("type", "unknown"),
                    "confidence": rca.get("confidence", 0.0),
                    "timestamp": timestamp_str,
                    "description": rca.get("description", ""),
                    "severity": rca.get("severity", "medium"),
                    "status": rca.get("status", "new"),
                    "remediation_playbook": rca.get("remediation_playbook"),
                    "remediation_success": rca.get("remediation_success"),
                    "remediation_timestamp": rca.get("remediation_timestamp"),
                    "root_cause": dict(cause) if cause else None,
                    "affected_services": [dict(service) for service in affected_services if service],
                    "root_causes": root_causes
                }
                incidents.append(incident)
            
            return {
                "incidents": incidents,
                "total": len(incidents),
                "filters": {
                    "status": status,
                    "severity": severity,
                    "limit": limit
                }
            }
            
    except Exception as e:
        logger.error(f"Error fetching incidents: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/incidents/{incident_id}")
async def get_incident(incident_id: str):
    """Get specific incident details"""
    try:
        with neo4j_conn.get_session() as session:
            query = """
            MATCH (rca:RCAFinding {id: $incident_id})
            OPTIONAL MATCH (rca)-[:ROOT_CAUSE]->(cause)
            OPTIONAL MATCH (rca)-[:AFFECTS]->(affected)
            RETURN rca, cause, collect(DISTINCT affected) as affected_services
            """
            
            result = session.run(query, {"incident_id": incident_id})
            record = result.single()
            
            if not record:
                raise HTTPException(status_code=404, detail="Incident not found")
            
            rca = record["rca"]
            cause = record["cause"]
            affected_services = record["affected_services"]
            
            return {
                "incident": {
                    "id": rca.get("id"),
                    "type": rca.get("type"),
                    "confidence": rca.get("confidence"),
                    "timestamp": rca.get("timestamp").iso_format() if hasattr(rca.get("timestamp"), 'iso_format') else str(rca.get("timestamp")),
                    "description": rca.get("description"),
                    "severity": rca.get("severity"),
                    "status": rca.get("status"),
                    "root_cause": dict(cause) if cause else None,
                    "affected_services": [dict(service) for service in affected_services]
                }
            }
            
    except Exception as e:
        logger.error(f"Error fetching incident {incident_id}: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/incidents/{incident_id}/rca")
async def get_incident_rca(incident_id: str, depth: int = 3):
    """Get RCA graph for incident with configurable depth"""
    try:
        with neo4j_conn.get_session() as session:
            query = """
            MATCH (rca:RCAFinding {id: $incident_id})
            OPTIONAL MATCH path = (rca)-[rels*1..$depth]->(node)
            WITH rca, 
                 [n IN nodes(path) | n] as path_nodes,
                 [r IN rels(path) | r] as path_rels
            RETURN rca,
                   REDUCE(s = [], n IN path_nodes | CASE WHEN n IS NOT NULL THEN s + n ELSE s END) as nodes,
                   REDUCE(s = [], r IN path_rels | CASE WHEN r IS NOT NULL THEN s + r ELSE s END) as relationships
            """
            
            result = session.run(query, {
                "incident_id": incident_id,
                "depth": depth
            })
            
            record = result.single()
            if not record:
                raise HTTPException(status_code=404, detail="Incident not found")
            
            rca_node = record["rca"]
            nodes = record["nodes"] or []
            relationships = record["relationships"] or []
            
            # Build graph response
            graph_nodes = []
            graph_relationships = []
            node_ids = set()
            
            # Add RCA node
            rca_props = dict(rca_node)
            graph_nodes.append({
                "id": f"rca_{rca_props['id']}",
                "type": "rca",
                "labels": list(rca_node.labels),
                "properties": rca_props
            })
            node_ids.add(rca_node.id)
            
            # Process all nodes in path
            for node in nodes:
                if node.id not in node_ids:
                    graph_nodes.append({
                        "id": f"node_{node.id}",
                        "type": "service" if "Service" in node.labels else "process" if "Process" in node.labels else "resource",
                        "labels": list(node.labels),
                        "properties": dict(node)
                    })
                    node_ids.add(node.id)
            
            # Process all relationships
            for rel in relationships:
                graph_relationships.append({
                    "id": f"rel_{rel.id}",
                    "type": rel.type,
                    "source": f"node_{rel.start_node.id}",
                    "target": f"node_{rel.end_node.id}",
                    "properties": dict(rel)
                })
            
            return {
                "incident": rca_props,
                "graph": {
                    "nodes": graph_nodes,
                    "relationships": graph_relationships
                },
                "metadata": {
                    "total_nodes": len(graph_nodes),
                    "total_relationships": len(graph_relationships),
                    "depth": depth
                }
            }
            
    except Exception as e:
        logger.error(f"Error fetching RCA for incident {incident_id}: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/remediate/{incident_id}")
async def trigger_remediation(
    incident_id: str, 
    request: RemediationRequest,
    background_tasks: BackgroundTasks
):
    """Trigger remediation playbook for incident"""
    try:
        with neo4j_conn.get_session() as session:
            # Verify incident exists
            result = session.run(
                "MATCH (rca:RCAFinding {id: $id}) RETURN rca",
                {"id": incident_id}
            )
            if not result.single():
                raise HTTPException(status_code=404, detail="Incident not found")
            
            # Update incident status
            session.run("""
            MATCH (rca:RCAFinding {id: $id})
            SET rca.status = 'remediating',
                rca.remediation_playbook = $playbook,
                rca.remediation_started = datetime(),
                rca.remediation_parameters = $parameters
            """, {
                "id": incident_id,
                "playbook": request.playbook,
                "parameters": request.parameters or {}
            })
            
            # Start background remediation task
            background_tasks.add_task(
                execute_remediation, 
                incident_id, 
                request.playbook, 
                request.parameters or {}
            )
            
            return {
                "status": "remediation_triggered",
                "incident_id": incident_id,
                "playbook": request.playbook,
                "message": f"Remediation playbook '{request.playbook}' has been triggered"
            }
            
    except Exception as e:
        logger.error(f"Error triggering remediation: {e}")
        raise HTTPException(status_code=500, detail=str(e))

async def execute_remediation(incident_id: str, playbook: str, parameters: Dict[str, Any]):
    """Execute remediation in background"""
    try:
        logger.info(f"Starting remediation for incident {incident_id} with playbook {playbook}")
        
        # Simulate remediation execution
        await asyncio.sleep(10)  # Simulate work
        
        # Determine success based on playbook type
        success = True
        if "rollback" in playbook:
            # Rollback operations might fail
            success = True  # Simulate success
        
        with neo4j_conn.get_session() as session:
            session.run("""
            MATCH (rca:RCAFinding {id: $id})
            SET rca.status = 'resolved',
                rca.remediation_success = $success,
                rca.remediation_completed = datetime(),
                rca.remediation_duration = duration.between(rca.remediation_started, datetime()).minutes
            """, {
                "id": incident_id,
                "success": success
            })
        
        logger.info(f"Successfully remediated incident {incident_id} with playbook {playbook}")
        
    except Exception as e:
        logger.error(f"Remediation failed for {incident_id}: {e}")
        with neo4j_conn.get_session() as session:
            session.run("""
            MATCH (rca:RCAFinding {id: $id})
            SET rca.status = 'failed',
                rca.remediation_success = false,
                rca.remediation_error = $error
            """, {
                "id": incident_id,
                "error": str(e)
            })

@app.get("/api/metrics")
async def get_platform_metrics():
    """Get platform KPIs and metrics"""
    try:
        with neo4j_conn.get_session() as session:
            # Calculate MTTR (Mean Time to Resolution)
            mttr_result = session.run("""
            MATCH (rca:RCAFinding)
            WHERE rca.remediation_completed IS NOT NULL 
              AND rca.remediation_started IS NOT NULL
            RETURN avg(duration.between(rca.remediation_started, rca.remediation_completed).minutes) as avg_mttr
            """)
            mttr_record = mttr_result.single()
            avg_mttr = mttr_record["avg_mttr"] or 0
            
            # Calculate RCA accuracy
            accuracy_result = session.run("""
            MATCH (rca:RCAFinding)
            RETURN count(*) as total_incidents,
                   sum(CASE WHEN rca.confidence >= 0.7 THEN 1 ELSE 0 END) as high_confidence_incidents
            """)
            acc_record = accuracy_result.single()
            total_incidents = acc_record["total_incidents"] or 0
            high_confidence = acc_record["high_confidence_incidents"] or 0
            rca_accuracy = high_confidence / total_incidents if total_incidents > 0 else 0
            
            # Count autonomous remediations
            auto_result = session.run("""
            MATCH (rca:RCAFinding {remediation_success: true})
            RETURN count(*) as successful_remediations
            """)
            auto_remediations = auto_result.single()["successful_remediations"] or 0
            
            # Count incidents by status
            status_result = session.run("""
            MATCH (rca:RCAFinding)
            RETURN rca.status as status, count(*) as count
            """)
            incidents_by_status = {
                record["status"]: record["count"] 
                for record in status_result
            }
            
            # Count incidents by severity
            severity_result = session.run("""
            MATCH (rca:RCAFinding)
            RETURN rca.severity as severity, count(*) as count
            """)
            incidents_by_severity = {
                record["severity"]: record["count"]
                for record in severity_result
            }
            
            return {
                "mttr_minutes": round(avg_mttr, 2),
                "rca_accuracy": round(rca_accuracy, 3),
                "autonomous_remediations": auto_remediations,
                "total_incidents": total_incidents,
                "incidents_by_status": incidents_by_status,
                "incidents_by_severity": incidents_by_severity,
                "active_incidents": incidents_by_status.get("new", 0) + incidents_by_status.get("investigating", 0),
                "timestamp": datetime.now().isoformat()
            }
            
    except Exception as e:
        logger.error(f"Error calculating metrics: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/playbooks")
async def get_playbooks():
    """Get available remediation playbooks"""
    return {
        "playbooks": [
            {
                "name": "restart-pod",
                "description": "Restart failing pod",
                "type": "immediate",
                "conditions": [
                    {
                        "metric": "pod_restart_count",
                        "operator": ">",
                        "value": 3,
                        "duration": "5m"
                    }
                ],
                "parameters": {
                    "namespace": {"type": "string", "required": True},
                    "pod_name": {"type": "string", "required": True}
                },
                "estimated_duration": "2m",
                "risk": "low"
            },
            {
                "name": "scale-up",
                "description": "Scale up deployment due to high load",
                "type": "immediate", 
                "conditions": [
                    {
                        "metric": "service_p99_latency",
                        "operator": ">",
                        "value": 2000,
                        "duration": "3m"
                    }
                ],
                "parameters": {
                    "deployment": {"type": "string", "required": True},
                    "namespace": {"type": "string", "required": True},
                    "replicas": {"type": "integer", "default": 3}
                },
                "estimated_duration": "1m",
                "risk": "medium"
            },
            {
                "name": "rollback-deployment",
                "description": "Rollback failed deployment to previous version",
                "type": "immediate",
                "conditions": [
                    {
                        "metric": "deployment_error_rate", 
                        "operator": ">",
                        "value": 0.1,
                        "duration": "2m"
                    }
                ],
                "parameters": {
                    "deployment": {"type": "string", "required": True},
                    "namespace": {"type": "string", "required": True}
                },
                "estimated_duration": "3m",
                "risk": "medium"
            },
            {
                "name": "canary-rollout",
                "description": "Gradual canary deployment with analysis",
                "type": "gradual",
                "conditions": [
                    {
                        "metric": "deployment_success_rate",
                        "operator": "<",
                        "value": 0.95,
                        "duration": "5m"
                    }
                ],
                "parameters": {
                    "deployment": {"type": "string", "required": True},
                    "namespace": {"type": "string", "required": True},
                    "steps": {"type": "array", "default": [10, 25, 50, 100]}
                },
                "estimated_duration": "15m",
                "risk": "low"
            }
        ]
    }

@app.get("/api/providers")
async def get_ai_providers():
    """Get available AI providers for analysis"""
    return {
        "providers": [
            {
                "name": "ollama",
                "models": ["llama3.1:8b", "codellama:7b", "qwen2.5-coder:1.5b"],
                "type": "local",
                "capabilities": ["rca_analysis", "remediation_suggestion"]
            },
            {
                "name": "openai",
                "models": ["gpt-4", "gpt-3.5-turbo"], 
                "type": "external",
                "capabilities": ["rca_analysis", "remediation_suggestion", "root_cause_explanation"]
            },
            {
                "name": "anthropic",
                "models": ["claude-3-5-sonnet-latest", "claude-3-opus-latest"],
                "type": "external",
                "capabilities": ["rca_analysis", "remediation_suggestion", "root_cause_explanation"]
            }
        ]
    }

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000, log_level="info")