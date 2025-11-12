from fastapi import FastAPI, HTTPException, Depends, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from neo4j import GraphDatabase
from typing import List, Dict, Optional
import os
import json
from datetime import datetime, timedelta
import logging
from pydantic import BaseModel

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="AIOps Platform API", version="1.0.0")

# CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Neo4j connection
class Neo4jConnection:
    def __init__(self):
        self.driver = GraphDatabase.driver(
            os.getenv("NEO4J_URI", "bolt://neo4j:7687"),
            auth=(
                os.getenv("NEO4J_USER", "neo4j"),
                os.getenv("NEO4J_PASSWORD", "password")
            )
        )
    
    def get_session(self):
        return self.driver.session()

neo4j_conn = Neo4jConnection()

# Pydantic models
class Incident(BaseModel):
    id: str
    type: str
    confidence: float
    timestamp: str
    description: str
    severity: str
    status: str
    remediation_playbook: Optional[str] = None
    remediation_success: Optional[bool] = None
    remediation_timestamp: Optional[str] = None

class RCARequest(BaseModel):
    incident_id: str

class RemediationRequest(BaseModel):
    playbook: str

# API endpoints
@app.get("/")
async def root():
    return {"message": "AIOps Platform API", "version": "1.0.0"}

@app.get("/api/health")
async def health():
    return {"status": "healthy", "timestamp": datetime.now().isoformat()}

@app.get("/api/incidents", response_model=Dict)
async def get_incidents(limit: int = 50, status: Optional[str] = None):
    """Get list of incidents with optional status filter"""
    try:
        with neo4j_conn.get_session() as session:
            query = """
            MATCH (rca:RCAFinding)
            WHERE $status IS NULL OR rca.status = $status
            OPTIONAL MATCH (rca)-[:ROOT_CAUSE]->(cause)
            OPTIONAL MATCH (rca)-[:AFFECTS]->(affected)
            RETURN rca, cause, affected
            ORDER BY rca.timestamp DESC
            LIMIT $limit
            """
            
            result = session.run(query, limit=limit, status=status)
            incidents = []
            
            for record in result:
                rca = record["rca"]
                incident = {
                    "id": rca.get("id", ""),
                    "type": rca.get("type", "unknown"),
                    "confidence": rca.get("confidence", 0.0),
                    "timestamp": rca.get("timestamp", ""),
                    "description": rca.get("description", ""),
                    "severity": rca.get("severity", "medium"),
                    "status": rca.get("status", "new"),
                    "remediation_playbook": rca.get("remediation_playbook"),
                    "remediation_success": rca.get("remediation_success"),
                    "remediation_timestamp": rca.get("remediation_timestamp"),
                    "root_cause": dict(record["cause"]) if record["cause"] else None,
                    "affected_services": [dict(node) for node in record["affected"]] if record["affected"] else []
                }
                incidents.append(incident)
            
            return {"incidents": incidents}
            
    except Exception as e:
        logger.error(f"Error fetching incidents: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/incidents/{incident_id}/rca")
async def get_incident_rca(incident_id: str):
    """Get detailed RCA graph for an incident"""
    try:
        with neo4j_conn.get_session() as session:
            query = """
            MATCH (rca:RCAFinding {id: $incident_id})
            OPTIONAL MATCH path = (rca)-[rels*1..3]->(node)
            UNWIND nodes(path) as n
            UNWIND rels as r
            RETURN COLLECT(DISTINCT n) as nodes, COLLECT(DISTINCT r) as relationships
            """
            
            result = session.run(query, incident_id=incident_id)
            record = result.single()
            
            if not record:
                raise HTTPException(status_code=404, detail="Incident not found")
            
            nodes = []
            relationships = []
            
            for node in record["nodes"]:
                nodes.append({
                    "id": str(node.id),
                    "labels": list(node.labels),
                    "properties": dict(node)
                })
            
            for rel in record["relationships"]:
                relationships.append({
                    "id": str(rel.id),
                    "type": rel.type,
                    "start": str(rel.start_node.id),
                    "end": str(rel.end_node.id),
                    "properties": dict(rel)
                })
            
            return {
                "nodes": nodes,
                "relationships": relationships
            }
            
    except Exception as e:
        logger.error(f"Error fetching RCA: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/remediate/{incident_id}")
async def trigger_remediation(incident_id: str, request: RemediationRequest, background_tasks: BackgroundTasks):
    """Trigger remediation for an incident"""
    try:
        with neo4j_conn.get_session() as session:
            # Update incident status
            session.run("""
            MATCH (rca:RCAFinding {id: $id})
            SET rca.status = 'remediating',
                rca.remediation_playbook = $playbook,
                rca.remediation_started = datetime()
            """, id=incident_id, playbook=request.playbook)
            
            # In background, execute the remediation
            background_tasks.add_task(execute_remediation, incident_id, request.playbook)
            
            return {
                "status": "remediation_triggered",
                "incident_id": incident_id,
                "playbook": request.playbook
            }
            
    except Exception as e:
        logger.error(f"Error triggering remediation: {e}")
        raise HTTPException(status_code=500, detail=str(e))

async def execute_remediation(incident_id: str, playbook: str):
    """Execute remediation in background"""
    try:
        # Simulate remediation execution
        import asyncio
        await asyncio.sleep(10)  # Simulate work
        
        with neo4j_conn.get_session() as session:
            session.run("""
            MATCH (rca:RCAFinding {id: $id})
            SET rca.status = 'resolved',
                rca.remediation_success = true,
                rca.remediation_completed = datetime()
            """, id=incident_id)
            
        logger.info(f"Successfully remediated incident {incident_id} with playbook {playbook}")
        
    except Exception as e:
        logger.error(f"Remediation failed for {incident_id}: {e}")
        with neo4j_conn.get_session() as session:
            session.run("""
            MATCH (rca:RCAFinding {id: $id})
            SET rca.status = 'failed',
                rca.remediation_success = false,
                rca.remediation_error = $error
            """, id=incident_id, error=str(e))

@app.get("/api/metrics")
async def get_platform_metrics():
    """Get platform metrics and KPIs"""
    try:
        with neo4j_conn.get_session() as session:
            # Calculate MTTR
            mttr_result = session.run("""
            MATCH (rca:RCAFinding)
            WHERE rca.remediation_completed IS NOT NULL AND rca.remediation_started IS NOT NULL
            RETURN avg(duration.between(rca.remediation_started, rca.remediation_completed).minutes) as avg_mttr
            """)
            mttr = mttr_result.single()["avg_mttr"] or 0
            
            # Calculate RCA accuracy (simplified)
            accuracy_result = session.run("""
            MATCH (rca:RCAFinding)
            RETURN count(*) as total,
                   sum(CASE WHEN rca.confidence > 0.7 THEN 1 ELSE 0 END) as high_confidence
            """)
            record = accuracy_result.single()
            accuracy = record["high_confidence"] / record["total"] if record["total"] > 0 else 0
            
            # Count autonomous remediations
            auto_result = session.run("""
            MATCH (rca:RCAFinding {remediation_success: true})
            RETURN count(*) as successful_remediations
            """)
            auto_remediations = auto_result.single()["successful_remediations"] or 0
            
            return {
                "mttr_minutes": round(mttr, 2),
                "rca_accuracy": round(accuracy, 3),
                "autonomous_remediations": auto_remediations,
                "total_incidents": record["total"],
                "active_incidents": session.run("MATCH (rca:RCAFinding {status: 'new'}) RETURN count(*) as count").single()["count"]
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
                "conditions": [
                    {
                        "metric": "pod_restart_count",
                        "operator": ">",
                        "value": 3,
                        "duration": "5m"
                    }
                ]
            },
            {
                "name": "scale-up", 
                "description": "Scale up deployment",
                "conditions": [
                    {
                        "metric": "service_p99_latency",
                        "operator": ">", 
                        "value": 2000,
                        "duration": "3m"
                    }
                ]
            },
            {
                "name": "rollback-deployment",
                "description": "Rollback failed deployment",
                "conditions": [
                    {
                        "metric": "deployment_error_rate", 
                        "operator": ">",
                        "value": 0.1,
                        "duration": "2m"
                    }
                ]
            }
        ]
    }

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)