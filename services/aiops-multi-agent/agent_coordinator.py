"""
Multi-Agent AIOps Orchestrator using LangGraph
Based on Microsoft AIOpsLab architecture (2025)
"""

import asyncio
import logging
from typing import Annotated, Any, Dict, List, TypedDict

from langchain_core.messages import AIMessage, HumanMessage
from langchain_openai import ChatOpenAI
from langgraph.graph import END, StateGraph
from langgraph.prebuilt import ToolExecutor

logger = logging.getLogger(__name__)


class AIOpsState(TypedDict):
    """Unified state object for multi-agent workflow"""

    incident_id: str
    messages: List[HumanMessage | AIMessage]
    anomaly_detected: bool
    root_cause: Dict[str, Any]
    remediation_plan: Dict[str, Any]
    safety_approved: bool
    applied: bool
    learned: bool
    next_agent: str


class AnomalyDetectorAgent:
    """ML-based anomaly detection agent"""

    def __init__(self, clickhouse_dsn: str):
        self.ch_client = clickhouse_dsn
        self.llm = ChatOpenAI(model="gpt-4o", temperature=0)

    async def analyze(self, state: AIOpsState) -> AIOpsState:
        """Detect anomalies using ClickHouse metrics"""
        incident_id = state["incident_id"]

        # Query metrics from ClickHouse
        query = f"""
        SELECT service, cpu_percent, memory_percent, latency_ms, error_rate
        FROM otel.metrics
        WHERE incident_id = '{incident_id}'
        AND timestamp > now() - INTERVAL 15 MINUTE
        ORDER BY timestamp DESC
        LIMIT 1000
        """

        # Simulate ClickHouse query (replace with actual async client)
        metrics = await self._query_clickhouse(query)

        # Use LLM for anomaly analysis
        prompt = f"""
        Analyze these metrics for anomalies:
        {metrics}

        Return JSON:
        {{
            "anomaly_detected": bool,
            "severity": "critical|high|medium|low",
            "affected_services": [],
            "explanation": str
        }}
        """

        response = await self.llm.ainvoke([HumanMessage(content=prompt)])
        result = eval(response.content)  # Use json.loads in production

        state["anomaly_detected"] = result["anomaly_detected"]
        state["messages"].append(
            AIMessage(content=f"Anomaly Detector: {result['explanation']}")
        )
        state["next_agent"] = "rca_analyzer" if result["anomaly_detected"] else "end"

        logger.info(
            f"Anomaly detection completed for {incident_id}: {result['anomaly_detected']}"
        )
        return state

    async def _query_clickhouse(self, query: str):
        # Placeholder - implement actual ClickHouse async client
        return {"cpu_percent": 95, "memory_percent": 80, "latency_ms": 1500}


class RCAAnalyzerAgent:
    """Causal AI-powered Root Cause Analysis"""

    def __init__(self, neo4j_uri: str, neo4j_user: str, neo4j_password: str):
        from neo4j import AsyncGraphDatabase

        self.driver = AsyncGraphDatabase.driver(
            neo4j_uri, auth=(neo4j_user, neo4j_password)
        )
        self.llm = ChatOpenAI(model="gpt-4o", temperature=0)

    async def analyze(self, state: AIOpsState) -> AIOpsState:
        """Perform causal RCA using Neo4j graph"""
        incident_id = state["incident_id"]

        # Query causal graph from Neo4j
        async with self.driver.session() as session:
            result = await session.run(
                """
                MATCH path = (incident:Incident {id: $incident_id})-[:CAUSED_BY*1..3]->(root)
                WHERE NOT (root)-[:CAUSED_BY]->()
                RETURN path, root
                ORDER BY length(path) DESC
                LIMIT 1
            """,
                incident_id=incident_id,
            )

            record = await result.single()
            if record:
                root_cause = record["root"]
                state["root_cause"] = {
                    "service": root_cause.get("service"),
                    "component": root_cause.get("component"),
                    "error_type": root_cause.get("error_type"),
                    "confidence": 0.92,
                }
            else:
                state["root_cause"] = {"error": "Root cause not found"}

        state["messages"].append(
            AIMessage(
                content=f"RCA Analyzer: Root cause identified - {state['root_cause']}"
            )
        )
        state["next_agent"] = "remediation_planner"

        logger.info(f"RCA completed for {incident_id}: {state['root_cause']}")
        return state

    async def close(self):
        await self.driver.close()


class RemediationPlannerAgent:
    """LLM + RAG-based remediation planning"""

    def __init__(self):
        from langchain_community.vectorstores import FAISS
        from langchain_openai import OpenAIEmbeddings

        self.llm = ChatOpenAI(model="gpt-4o", temperature=0.3)
        self.embeddings = OpenAIEmbeddings()

        # Load playbook knowledge base
        self.playbook_db = FAISS.load_local(
            "data/playbook_vectors",
            self.embeddings,
            allow_dangerous_deserialization=True,
        )

    async def analyze(self, state: AIOpsState) -> AIOpsState:
        """Generate remediation plan using RAG"""
        root_cause = state["root_cause"]

        # Retrieve relevant playbooks
        query = f"Remediation for {root_cause.get('error_type')} in {root_cause.get('service')}"
        docs = await self.playbook_db.asimilarity_search(query, k=3)

        playbooks = "\n\n".join([doc.page_content for doc in docs])

        # Generate plan with LLM
        prompt = f"""
        Root Cause: {root_cause}

        Available Playbooks:
        {playbooks}

        Generate a detailed remediation plan as JSON:
        {{
            "actions": [
                {{"type": "restart|scale|rollback|patch", "target": str, "params": dict}}
            ],
            "estimated_mttr": int,  # seconds
            "risk_level": "low|medium|high",
            "rollback_plan": str
        }}
        """

        response = await self.llm.ainvoke([HumanMessage(content=prompt)])
        plan = eval(response.content)  # Use json.loads in production

        state["remediation_plan"] = plan
        state["messages"].append(
            AIMessage(
                content=f"Remediation Planner: Generated plan with {len(plan['actions'])} actions"
            )
        )
        state["next_agent"] = "safety_validator"

        logger.info(f"Remediation plan generated: {len(plan['actions'])} actions")
        return state


class SafetyValidatorAgent:
    """Rule-based safety validation + LLM verification"""

    FORBIDDEN_PATTERNS = [
        r"rm -rf /",
        r"DROP DATABASE",
        r"kubectl delete namespace default",
    ]

    def __init__(self):
        self.llm = ChatOpenAI(model="gpt-4o", temperature=0)

    async def analyze(self, state: AIOpsState) -> AIOpsState:
        """Validate remediation plan safety"""
        plan = state["remediation_plan"]

        # Rule-based validation
        safe = True
        violations = []

        for action in plan["actions"]:
            # Check for forbidden patterns
            action_str = str(action)
            for pattern in self.FORBIDDEN_PATTERNS:
                import re

                if re.search(pattern, action_str, re.IGNORECASE):
                    safe = False
                    violations.append(f"Forbidden pattern detected: {pattern}")

        # LLM safety check
        prompt = f"""
        Review this remediation plan for safety issues:
        {plan}

        Check for:
        - Data loss risks
        - Service disruption
        - Security vulnerabilities
        - Blast radius too large

        Return JSON:
        {{
            "safe": bool,
            "concerns": [str],
            "recommendations": [str]
        }}
        """

        response = await self.llm.ainvoke([HumanMessage(content=prompt)])
        llm_check = eval(response.content)

        safe = safe and llm_check["safe"]
        violations.extend(llm_check["concerns"])

        state["safety_approved"] = safe
        state["messages"].append(
            AIMessage(
                content=f"Safety Validator: {'APPROVED' if safe else 'REJECTED'} - {violations}"
            )
        )
        state["next_agent"] = "apply" if safe else "end"

        logger.info(f"Safety validation: {safe}, violations: {violations}")
        return state


class LearningAgent:
    """Continuous learning from incident outcomes"""

    def __init__(self, clickhouse_dsn: str):
        self.ch_client = clickhouse_dsn

    async def analyze(self, state: AIOpsState) -> AIOpsState:
        """Store incident knowledge for future use"""
        incident_id = state["incident_id"]

        # Store incident outcome in ClickHouse
        insert_query = """
        INSERT INTO otel.incident_learnings
        (incident_id, root_cause, remediation_plan, outcome, mttr, timestamp)
        VALUES
        """

        learning = {
            "incident_id": incident_id,
            "root_cause": state["root_cause"],
            "plan": state["remediation_plan"],
            "success": state["applied"],
            "timestamp": "now()",
        }

        # Insert to ClickHouse (placeholder)
        await self._insert_learning(learning)

        # Update vector DB with new playbook if successful
        if state["applied"]:
            from langchain.docstore.document import Document
            from langchain_community.vectorstores import FAISS
            from langchain_openai import OpenAIEmbeddings

            embeddings = OpenAIEmbeddings()
            playbook_db = FAISS.load_local(
                "data/playbook_vectors",
                embeddings,
                allow_dangerous_deserialization=True,
            )

            # Add successful remediation to knowledge base
            doc = Document(
                page_content=f"""
                Root Cause: {state["root_cause"]}
                Remediation: {state["remediation_plan"]}
                Outcome: Success
                MTTR: {state["remediation_plan"].get("estimated_mttr")}s
                """,
                metadata={"incident_id": incident_id},
            )

            playbook_db.add_documents([doc])
            playbook_db.save_local("data/playbook_vectors")

        state["learned"] = True
        state["next_agent"] = "end"

        logger.info(f"Learning completed for {incident_id}")
        return state

    async def _insert_learning(self, learning: dict):
        # Placeholder - implement actual ClickHouse async client
        pass


class AIOpsCoordinator:
    """Main orchestrator using LangGraph"""

    def __init__(
        self, clickhouse_dsn: str, neo4j_uri: str, neo4j_user: str, neo4j_password: str
    ):
        # Initialize agents
        self.anomaly_detector = AnomalyDetectorAgent(clickhouse_dsn)
        self.rca_analyzer = RCAAnalyzerAgent(neo4j_uri, neo4j_user, neo4j_password)
        self.remediation_planner = RemediationPlannerAgent()
        self.safety_validator = SafetyValidatorAgent()
        self.learning_agent = LearningAgent(clickhouse_dsn)

        # Build LangGraph workflow
        self.workflow = self._build_workflow()

    def _build_workflow(self) -> StateGraph:
        """Build LangGraph state machine"""
        workflow = StateGraph(AIOpsState)

        # Add nodes (agents)
        workflow.add_node("anomaly_detector", self.anomaly_detector.analyze)
        workflow.add_node("rca_analyzer", self.rca_analyzer.analyze)
        workflow.add_node("remediation_planner", self.remediation_planner.analyze)
        workflow.add_node("safety_validator", self.safety_validator.analyze)
        workflow.add_node("apply", self._apply_remediation)
        workflow.add_node("learning", self.learning_agent.analyze)

        # Define edges (control flow)
        workflow.set_entry_point("anomaly_detector")

        # Conditional routing based on state
        workflow.add_conditional_edges(
            "anomaly_detector",
            lambda state: state["next_agent"],
            {"rca_analyzer": "rca_analyzer", "end": END},
        )

        workflow.add_edge("rca_analyzer", "remediation_planner")
        workflow.add_edge("remediation_planner", "safety_validator")

        workflow.add_conditional_edges(
            "safety_validator",
            lambda state: state["next_agent"],
            {"apply": "apply", "end": END},
        )

        workflow.add_edge("apply", "learning")
        workflow.add_edge("learning", END)

        return workflow.compile()

    async def _apply_remediation(self, state: AIOpsState) -> AIOpsState:
        """Execute remediation actions"""
        plan = state["remediation_plan"]

        # Call remediation-controller API
        import httpx

        async with httpx.AsyncClient() as client:
            response = await client.post(
                "http://remediation-controller.platform-aiops.svc:8080/api/v1/execute",
                json={"incident_id": state["incident_id"], "actions": plan["actions"]},
            )

            if response.status_code == 200:
                state["applied"] = True
                state["messages"].append(
                    AIMessage(content=f"Remediation applied successfully")
                )
            else:
                state["applied"] = False
                state["messages"].append(
                    AIMessage(content=f"Remediation failed: {response.text}")
                )

        state["next_agent"] = "learning"
        return state

    async def orchestrate(self, incident_id: str) -> Dict[str, Any]:
        """Main orchestration entry point"""
        initial_state: AIOpsState = {
            "incident_id": incident_id,
            "messages": [HumanMessage(content=f"Processing incident {incident_id}")],
            "anomaly_detected": False,
            "root_cause": {},
            "remediation_plan": {},
            "safety_approved": False,
            "applied": False,
            "learned": False,
            "next_agent": "anomaly_detector",
        }

        # Execute workflow
        final_state = await self.workflow.ainvoke(initial_state)

        return {
            "incident_id": incident_id,
            "anomaly_detected": final_state["anomaly_detected"],
            "root_cause": final_state["root_cause"],
            "remediation_applied": final_state["applied"],
            "messages": [msg.content for msg in final_state["messages"]],
        }

    async def close(self):
        """Cleanup resources"""
        await self.rca_analyzer.close()


# FastAPI integration
from fastapi import BackgroundTasks, FastAPI

app = FastAPI(title="AIOps Multi-Agent Orchestrator")

coordinator = None


@app.on_event("startup")
async def startup():
    global coordinator
    import os

    coordinator = AIOpsCoordinator(
        clickhouse_dsn=os.getenv("CLICKHOUSE_DSN"),
        neo4j_uri=os.getenv("NEO4J_URI"),
        neo4j_user=os.getenv("NEO4J_USER"),
        neo4j_password=os.getenv("NEO4J_PASSWORD"),
    )


@app.on_event("shutdown")
async def shutdown():
    await coordinator.close()


@app.post("/api/v1/incidents/{incident_id}/orchestrate")
async def orchestrate_incident(incident_id: str, background_tasks: BackgroundTasks):
    """Trigger multi-agent orchestration"""
    background_tasks.add_task(coordinator.orchestrate, incident_id)
    return {"status": "orchestration_started", "incident_id": incident_id}


@app.get("/api/v1/health")
async def health():
    return {"status": "healthy"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
