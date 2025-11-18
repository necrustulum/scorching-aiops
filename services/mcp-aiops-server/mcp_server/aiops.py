import os
import json
import requests
from mcp.server import Server
from mcp.types import TextContent, Tool

# AI platform MCP server integrates with:
# - AIOps incidents/RCA API (CORRELATOR_URL)
# - Remediation controller (REMEDIATION_URL)


class AIPlatformMCPServer:
    def __init__(self) -> None:
        # CORRELATOR_URL можно направить как на старый correlator,
        # так и на apps/webui/backend/api.py (они имеют одинаковые маршруты /api/incidents*).
        self.correlator_url = os.getenv("CORRELATOR_URL", "http://aiops-correlator:8080")
        self.remediation_url = os.getenv(
            "REMEDIATION_URL",
            "http://remediation-controller.platform-remediation-controller.svc:8080",
        )

    async def get_incidents(self, limit: int = 50):
        """Получить список инцидентов из AIOps‑API."""
        try:
            resp = requests.get(
                f"{self.correlator_url}/api/incidents",
                params={"limit": limit},
                timeout=10,
            )
            resp.raise_for_status()
            return resp.json()
        except Exception as e:
            return {"error": str(e)}

    async def analyze_incident_rca(self, incident_id: str):
        """Получить RCA‑граф для инцидента."""
        try:
            # apps/webui/backend/api.py реализует этот маршрут.
            resp = requests.get(
                f"{self.correlator_url}/api/incidents/{incident_id}/rca",
                timeout=10,
            )
            resp.raise_for_status()
            return resp.json()
        except Exception as e:
            return {"error": str(e)}

    async def trigger_remediation(
        self,
        incident_id: str,
        playbook: str | None = None,
        parameters: dict | None = None,
    ):
        """
        Триггер ремедиации через новый контроллер.

        Сейчас remediation-controller сам выбирает playbook на основе RCA и фидбэка,
        но мы всё равно передаём incident_id/playbook/parameters в JSON для логирования
        и дальнейшего развития (твой Go‑код может начать это использовать). [attached_file:65]
        """
        payload = {
            "incident_id": incident_id,
            "playbook": playbook,
            "parameters": parameters or {},
            "triggered_by": "refact-mcp",
        }
        try:
            resp = requests.post(
                f"{self.remediation_url}/api/remediation/trigger",
                json=payload,
                timeout=10,
            )
            resp.raise_for_status()
            # контроллер сейчас возвращает простой JSON {"status":"triggered"}
            return resp.json()
        except Exception as e:
            return {"error": str(e)}


server = Server("aiops-platform")


@server.list_tools()
async def list_tools():
    return [
        Tool(
            name="get_incidents",
            description="Get list of recent incidents from the AIOps platform",
            inputSchema={
                "type": "object",
                "properties": {
                    "limit": {
                        "type": "integer",
                        "description": "Number of incidents to return (default 50)",
                    }
                },
            },
        ),
        Tool(
            name="analyze_incident_rca",
            description="Get RCA graph for a specific incident",
            inputSchema={
                "type": "object",
                "properties": {
                    "incident_id": {
                        "type": "string",
                        "description": "ID of the incident (rca.id in Neo4j)",
                    }
                },
                "required": ["incident_id"],
            },
        ),
        Tool(
            name="trigger_remediation",
            description=(
                "Trigger remediation for an incident. "
                "The remediation controller may override the playbook based on feedback."
            ),
            inputSchema={
                "type": "object",
                "properties": {
                    "incident_id": {
                        "type": "string",
                        "description": "Incident ID (RCAFinding.id)",
                    },
                    "playbook": {
                        "type": "string",
                        "description": "Suggested playbook name "
                        "(restart-pod | scale-up | rollback-deployment)",
                        "enum": ["restart-pod", "scale-up", "rollback-deployment"],
                    },
                    "parameters": {
                        "type": "object",
                        "description": "Optional parameters for the playbook",
                    },
                },
                "required": ["incident_id"],
            },
        ),
    ]


@server.call_tool()
async def call_tool(name: str, arguments: dict):
    aiops = AIPlatformMCPServer()

    if name == "get_incidents":
        limit = int(arguments.get("limit", 50))
        result = await aiops.get_incidents(limit)
        return [TextContent(type="text", text=json.dumps(result, ensure_ascii=False, indent=2))]

    if name == "analyze_incident_rca":
        incident_id = arguments["incident_id"]
        result = await aiops.analyze_incident_rca(incident_id)
        return [TextContent(type="text", text=json.dumps(result, ensure_ascii=False, indent=2))]

    if name == "trigger_remediation":
        incident_id = arguments["incident_id"]
        playbook = arguments.get("playbook")
        parameters = arguments.get("parameters", {})
        result = await aiops.trigger_remediation(incident_id, playbook, parameters)
        return [TextContent(type="text", text=json.dumps(result, ensure_ascii=False, indent=2))]

    raise ValueError(f"Unknown tool: {name}")


if __name__ == "__main__":
    server.run()
