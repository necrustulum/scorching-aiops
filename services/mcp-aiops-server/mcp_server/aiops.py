import os
import requests
from mcp.server import Server
from mcp.types import TextContent, Tool
import pydantic

class AIPlatformMCPServer:
    def __init__(self):
        self.neo4j_uri = os.getenv("NEO4J_URI")
        self.correlator_url = os.getenv("CORRELATOR_URL")
        self.remediation_url = os.getenv("REMEDIATION_URL")
        
    async def get_incidents(self, limit: int = 50):
        """Get list of incidents from correlator"""
        try:
            response = requests.get(f"{self.correlator_url}/api/incidents?limit={limit}")
            return response.json()
        except Exception as e:
            return {"error": str(e)}
    
    async def analyze_incident_rca(self, incident_id: str):
        """Get detailed RCA analysis for incident"""
        try:
            # Get incident details from correlator
            response = requests.get(f"{self.correlator_url}/api/incidents/{incident_id}/rca")
            return response.json()
        except Exception as e:
            return {"error": str(e)}
    
    async def trigger_remediation(self, incident_id: str, playbook: str, parameters: dict = None):
        """Trigger remediation playbook"""
        try:
            payload = {
                "incident_id": incident_id,
                "playbook": playbook,
                "parameters": parameters or {},
                "triggered_by": "refact-agent"
            }
            response = requests.post(f"{self.remediation_url}/api/remediate", json=payload)
            return response.json()
        except Exception as e:
            return {"error": str(e)}

# MCP Server implementation
server = Server("aiops-platform")

@server.list_tools()
async def list_tools():
    return [
        Tool(
            name="get_incidents",
            description="Get list of recent incidents",
            inputSchema={
                "type": "object",
                "properties": {
                    "limit": {"type": "integer", "description": "Number of incidents to return"}
                }
            }
        ),
        Tool(
            name="analyze_incident_rca", 
            description="Get RCA analysis for incident",
            inputSchema={
                "type": "object",
                "properties": {
                    "incident_id": {"type": "string", "description": "ID of the incident"}
                },
                "required": ["incident_id"]
            }
        ),
        Tool(
            name="trigger_remediation",
            description="Trigger remediation playbook",
            inputSchema={
                "type": "object", 
                "properties": {
                    "incident_id": {"type": "string"},
                    "playbook": {"type": "string", "enum": ["restart-pod", "scale-up", "rollback-deployment"]},
                    "parameters": {"type": "object"}
                },
                "required": ["incident_id", "playbook"]
            }
        )
    ]

@server.call_tool()
async def call_tool(name: str, arguments: dict):
    aiops = AIPlatformMCPServer()
    
    if name == "get_incidents":
        limit = arguments.get("limit", 50)
        result = await aiops.get_incidents(limit)
        return [TextContent(type="text", text=str(result))]
        
    elif name == "analyze_incident_rca":
        incident_id = arguments["incident_id"]
        result = await aiops.analyze_incident_rca(incident_id)
        return [TextContent(type="text", text=str(result))]
        
    elif name == "trigger_remediation":
        result = await aiops.trigger_remediation(
            arguments["incident_id"],
            arguments["playbook"], 
            arguments.get("parameters", {})
        )
        return [TextContent(type="text", text=str(result))]
    
    raise ValueError(f"Unknown tool: {name}")

if __name__ == "__main__":
    server.run()