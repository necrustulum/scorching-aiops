from fastapi import FastAPI, HTTPException, Depends
from fastapi.middleware.cors import CORSMiddleware
from neo4j import GraphDatabase
from typing import List, Dict, Optional
import os
import json
from datetime import datetime
import logging

# Configure logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="AIOps Platform API", version="1.0.0")

# Configure CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Configure appropriately for production
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Neo4j connection
neo4j_uri = os.getenv("NEO4J_URI", "bolt://neo4j:7687")
neo4j_user = os.getenv("NEO4J_USER", "neo4j")
neo4j_password = os.getenv("NEO4J_PASSWORD", "password")

def get_neo4j_session():
    driver = GraphDatabase.driver(neo4j_uri, auth=(neo4j_user, neo4j_password))
    session = driver.session()
    try:
        yield session
    finally:
        session.close()
        driver.close()

@app.get("/")
async def root():
    return {"message": "AIOps Platform API", "version": "1.0.0"}

@app.get("/api/incidents")
def get_incidents(neo4j_session = Depends(get_neo4j_session)):
    """Get list of incidents with RCA findings"""
    query = """
    MATCH (f:RCAFinding)
    OPTIONAL MATCH (f)-[:ROOT_CAUSE]->(cause)
    OPTIONAL MATCH (f)-[:AFFECTS]->(affected)
    RETURN f, cause, affected
    ORDER BY f.timestamp DESC
    LIMIT 50
    """
    
    result = neo4j_session.run(query)
    incidents = []
    
    for record in result:
        finding = record["f"]
        incident = {
            "id": str(finding.id),
            "type": finding["type"],
            "confidence": finding["confidence"],
            "timestamp": finding["timestamp"].isoformat(),
            "description": finding["description"],
            "processed": finding.get("processed", False),
            "remediation_playbook": finding.get("remediation_playbook"),
            "remediation_success": finding.get("remediation_success"),
            "remediation_timestamp": finding.get("remediation_timestamp").isoformat() if finding.get("remediation_timestamp") else None,
            "root_cause": dict(record["cause"]) if record["cause"] else None,
            "affected": [dict(node) for node in record["affected"]] if record["affected"] else []
        }
        incidents.append(incident)
    
    return {"incidents": incidents}

@app.get("/api/incidents/{incident_id}/rca")
def get_incident_rca(incident_id: str, neo4j_session = Depends(get_neo4j_session)):
    """Get detailed RCA path for an incident"""
    query = """
    MATCH (f:RCAFinding)-[r*1..3]->(n)
    WHERE ID(f) = $incident_id
    RETURN f, r, n
    """
    
    result = neo4j_session.run(query, incident_id=int(incident_id))
    
    if not result.peek():
        raise HTTPException(status_code=404, detail="Incident not found")
    
    nodes = []
    relationships = []
    node_ids = set()
    
    for record in result:
        # Add finding node
        finding = record["f"]
        if finding.id not in node_ids:
            nodes.append({
                "id": str(finding.id),
                "labels": list(finding.labels),
                "properties": dict(finding)
            })
            node_ids.add(finding.id)
        
        # Add related nodes and relationships
        for rel in record["r"]:
            if hasattr(rel, 'start_node') and hasattr(rel, 'end_node'):
                start_node = rel.start_node
                end_node = rel.end_node
                
                # Add start node if not already added
                if start_node.id not in node_ids:
                    nodes.append({
                        "id": str(start_node.id),
                        "labels": list(start_node.labels),
                        "properties": dict(start_node)
                    })
                    node_ids.add(start_node.id)
                
                # Add end node if not already added
                if end_node.id not in node_ids:
                    nodes.append({
                        "id": str(end_node.id),
                        "labels": list(end_node.labels),
                        "properties": dict(end_node)
                    })
                    node_ids.add(end_node.id)
                
                # Add relationship
                relationships.append({
                    "id": str(rel.id) if hasattr(rel, 'id') else f"rel_{len(relationships)}",
                    "type": rel.type,
                    "start": str(start_node.id),
                    "end": str(end_node.id),
                    "properties": dict(rel) if hasattr(rel, 'properties') else {}
                })
    
    return {"nodes": nodes, "relationships": relationships}

@app.post("/api/remediation/{incident_id}")
def trigger_remediation(incident_id: str, playbook: str, neo4j_session = Depends(get_neo4j_session)):
    """Trigger remediation playbook for an incident"""
    # Update the incident to mark remediation as triggered
    query = """
    MATCH (f:RCAFinding)
    WHERE ID(f) = $incident_id
    SET f.remediation_triggered = true, f.remediation_playbook = $playbook,
        f.remediation_timestamp = datetime()
    RETURN f
    """
    
    result = neo4j_session.run(query, incident_id=int(incident_id), playbook=playbook)
    
    if not result.peek():
        raise HTTPException(status_code=404, detail="Incident not found")
    
    logger.info(f"Triggered remediation playbook '{playbook}' for incident {incident_id}")
    
    return {
        "status": "triggered",
        "incident_id": incident_id,
        "playbook": playbook,
        "message": "Remediation playbook has been triggered"
    }

@app.get("/api/metrics")
def get_metrics():
    """Get platform metrics"""
    # In a real implementation, this would query Prometheus or other metrics stores
    # For now, return mock data
    return {
        "mttr": 12.5,  # minutes
        "rca_accuracy": 0.87,  # 87%
        "autonomous_remediations": 0.72,  # 72%
        "alert_noise_reduction": 0.48,  # 48%
        "ebpf_overhead": 0.02,  # 2%
        "total_incidents": 156,
        "resolved_incidents": 142,
        "active_incidents": 14
    }

@app.get("/api/health")
def health_check():
    """Health check endpoint"""
    return {"status": "healthy", "timestamp": datetime.now().isoformat()}

@app.get("/api/providers")
async def get_providers():
    """Get available AI providers and models"""
    return {
        "providers": [
            {
                "name": "ollama",
                "models": ["llama3.1:8b", "codellama:7b", "qwen2.5-coder:1.5b"],
                "type": "local"
            },
            {
                "name": "openai", 
                "models": ["gpt-4", "gpt-3.5-turbo"],
                "type": "external"
            },
            {
                "name": "anthropic",
                "models": ["claude-3-5-sonnet-latest", "claude-3-opus-latest"],
                "type": "external"
            }
        ]
    }

@app.post("/api/analyze-with-provider")
async def analyze_with_provider(provider: str, model: str, incident_data: dict):
    """Analyze incident with specific provider"""
    # Здесь интеграция с выбранным провайдером
    if provider == "ollama":
        analysis = await call_ollama(model, incident_data)
    elif provider == "openai":
        analysis = await call_openai(model, incident_data)
    else:
        analysis = await call_anthropic(model, incident_data)
    
    return analysis

@app.get("/api/playbooks")
def get_playbooks():
    """Get available remediation playbooks"""
    return {
        "playbooks": [
            {
                "name": "restart-pod",
                "description": "Restart a pod when it's in error state",
                "conditions": [
                    {
                        "metric": "pod_restart_count",
                        "operator": ">",
                        "value": 3,
                        "duration": "5m"
                    }
                ],
                "actions": [
                    {
                        "type": "kubectl",
                        "command": "delete pod {{ .pod_name }} -n {{ .namespace }}",
                        "description": "Delete pod to trigger a restart"
                    }
                ],
                "success_criteria": [
                    {
                        "metric": "pod_ready_status",
                        "operator": "==",
                        "value": "true",
                        "duration": "2m"
                    }
                ]
            },
            {
                "name": "scale-up",
                "description": "Scale up a deployment when latency is high",
                "conditions": [
                    {
                        "metric": "service_p99_latency",
                        "operator": ">",
                        "value": 2000,
                        "duration": "3m"
                    }
                ],
                "actions": [
                    {
                        "type": "kubectl",
                        "command": "scale deployment {{ .deployment_name }} --replicas={{ .current_replicas + 2 }} -n {{ .namespace }}",
                        "description": "Scale up deployment by 2 replicas"
                    }
                ],
                "success_criteria": [
                    {
                        "metric": "service_p99_latency",
                        "operator": "<",
                        "value": 1000,
                        "duration": "5m"
                    }
                ]
            }
        ]
    }

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)