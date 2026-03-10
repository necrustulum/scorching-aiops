"""
Causal AI Correlator - Advanced Root Cause Analysis
Replaces simple correlation with causal inference
"""
import asyncio
import logging
from datetime import datetime, timedelta
from typing import Dict, List, Optional, Tuple
from dataclasses import dataclass
from collections import defaultdict

import networkx as nx
import pandas as pd
import numpy as np
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from prometheus_client import Counter, Histogram, generate_latest
import httpx

# Causal inference libraries
try:
    from causalnex.structure import StructureModel
    from causalnex.network import BayesianNetwork
except ImportError:
    logging.warning("causalnex not available, using fallback")
    StructureModel = None
    BayesianNetwork = None

from statsmodels.tsa.stattools import grangercausalitytests

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="Causal AI Correlator")

# Metrics
CAUSAL_ANALYSIS_DURATION = Histogram('causal_analysis_duration_seconds', 'Time spent on causal analysis')
ROOT_CAUSE_FOUND = Counter('root_cause_found_total', 'Number of root causes identified')
CAUSAL_GRAPH_NODES = Counter('causal_graph_nodes_total', 'Number of nodes in causal graph')

# Configuration
CLICKHOUSE_URL = "http://clickhouse.platform-clickhouse:8123"
NEO4J_URL = "bolt://neo4j.platform-neo4j:7687"

@dataclass
class CausalRelation:
    """Represents a causal relationship between two entities"""
    cause: str
    effect: str
    strength: float  # 0-1
    confidence: float  # 0-1
    lag_seconds: int  # time lag between cause and effect
    evidence: List[str]  # supporting evidence

@dataclass
class RootCause:
    """Identified root cause with supporting evidence"""
    node: str
    node_type: str  # service, metric, alert, infrastructure
    confidence: float
    causal_path: List[str]
    impact_radius: int  # number of affected downstream services
    estimated_fix_time: int  # minutes
    remediation_actions: List[Dict]

class IncidentInput(BaseModel):
    incident_id: str
    symptom: str  # observed issue (e.g., "high latency in checkout service")
    affected_services: List[str]
    start_time: datetime
    alerts: List[Dict]
    metrics: Optional[Dict] = None

class CausalGraph:
    """Maintains and analyzes the causal graph of system components"""
    
    def __init__(self):
        self.graph = nx.DiGraph()
        self.historical_incidents = []
        self.granger_cache = {}
        
    async def build_from_telemetry(self, lookback_hours: int = 24):
        """Build causal graph from historical telemetry data"""
        logger.info(f"Building causal graph from last {lookback_hours} hours")
        
        # Fetch time-series data from ClickHouse
        async with httpx.AsyncClient() as client:
            query = f"""
            SELECT 
                service_name,
                metric_name,
                timestamp,
                value
            FROM otel.metrics
            WHERE timestamp > now() - INTERVAL {lookback_hours} HOUR
            ORDER BY timestamp
            FORMAT JSONEachRow
            """
            
            response = await client.post(
                CLICKHOUSE_URL,
                data=query,
                timeout=30.0
            )
            
            if response.status_code != 200:
                logger.error(f"ClickHouse query failed: {response.text}")
                return
            
            # Parse data into time series
            data = [line for line in response.text.strip().split('\n')]
            df = pd.DataFrame([eval(line) for line in data])
            
        # Build nodes (services, metrics)
        services = df['service_name'].unique()
        for service in services:
            self.graph.add_node(service, type='service')
            CAUSAL_GRAPH_NODES.inc()
        
        # Identify causal relationships using Granger causality
        await self._discover_granger_causality(df)
        
        # Add structural dependencies from service mesh
        await self._add_service_dependencies()
        
        logger.info(f"Causal graph built: {self.graph.number_of_nodes()} nodes, {self.graph.number_of_edges()} edges")
        
    async def _discover_granger_causality(self, df: pd.DataFrame):
        """Discover causal relationships using Granger causality tests"""
        
        # Pivot to get time series per metric
        metrics_pivot = df.pivot_table(
            index='timestamp',
            columns=['service_name', 'metric_name'],
            values='value'
        ).fillna(method='ffill')
        
        # Test all pairs of metrics for Granger causality
        columns = metrics_pivot.columns
        
        for i, col_a in enumerate(columns):
            for col_b in columns[i+1:]:
                if col_a == col_b:
                    continue
                
                # Check cache
                cache_key = f"{col_a}->{col_b}"
                if cache_key in self.granger_cache:
                    continue
                
                try:
                    # Extract service names
                    service_a = col_a[0] if isinstance(col_a, tuple) else col_a
                    service_b = col_b[0] if isinstance(col_b, tuple) else col_b
                    
                    # Prepare data for Granger test
                    test_data = pd.DataFrame({
                        'a': metrics_pivot[col_a],
                        'b': metrics_pivot[col_b]
                    }).dropna()
                    
                    if len(test_data) < 20:  # need enough samples
                        continue
                    
                    # Granger causality test (A -> B)
                    results = grangercausalitytests(test_data[['b', 'a']], maxlag=5, verbose=False)
                    
                    # Extract p-values
                    p_values = [r[0]['ssr_ftest'][1] for r in results.values()]
                    min_p_value = min(p_values)
                    
                    # If significant (p < 0.05), add edge
                    if min_p_value < 0.05:
                        strength = 1 - min_p_value  # higher when p-value lower
                        lag = p_values.index(min_p_value) + 1  # lag in time periods
                        
                        self.graph.add_edge(
                            service_a,
                            service_b,
                            weight=strength,
                            causal_strength='STRONG' if strength > 0.9 else 'MEDIUM',
                            lag=lag,
                            method='granger'
                        )
                        
                        logger.debug(f"Granger causality: {service_a} -> {service_b} (strength={strength:.2f}, lag={lag})")
                        
                        self.granger_cache[cache_key] = True
                        
                except Exception as e:
                    logger.debug(f"Granger test failed for {col_a} -> {col_b}: {e}")
                    continue
    
    async def _add_service_dependencies(self):
        """Add structural dependencies from service mesh"""
        # TODO: Query service mesh (Istio/Linkerd) for call graph
        # For now, add placeholder dependencies
        
        # Example: payment-service -> database-service
        example_deps = [
            ('payment-service', 'database-service', 0.95),
            ('checkout-api', 'payment-service', 0.90),
            ('frontend', 'checkout-api', 0.85),
        ]
        
        for src, dst, strength in example_deps:
            if not self.graph.has_edge(src, dst):
                self.graph.add_edge(
                    src, dst,
                    weight=strength,
                    causal_strength='STRUCTURAL',
                    method='service_mesh'
                )
    
    def find_root_causes(self, symptom_node: str, max_depth: int = 5) -> List[RootCause]:
        """Find root causes for a given symptom using causal graph traversal"""
        
        if symptom_node not in self.graph:
            logger.warning(f"Symptom node {symptom_node} not in causal graph")
            return []
        
        root_causes = []
        
        # Find all nodes that can reach the symptom (upstream causes)
        try:
            # Get all ancestors (nodes that can cause this symptom)
            ancestors = nx.ancestors(self.graph, symptom_node)
            
            for ancestor in ancestors:
                # Find shortest causal path
                try:
                    path = nx.shortest_path(self.graph, ancestor, symptom_node)
                    
                    # Calculate path strength (minimum edge weight along path)
                    path_strength = min(
                        self.graph[u][v]['weight']
                        for u, v in zip(path, path[1:])
                    )
                    
                    # Calculate impact radius (number of nodes this affects)
                    descendants = nx.descendants(self.graph, ancestor)
                    impact_radius = len(descendants)
                    
                    # Estimate fix time based on node type
                    node_type = self.graph.nodes[ancestor].get('type', 'service')
                    fix_time = self._estimate_fix_time(ancestor, node_type)
                    
                    # Generate remediation actions
                    remediation = self._generate_remediation(ancestor, node_type, path)
                    
                    root_cause = RootCause(
                        node=ancestor,
                        node_type=node_type,
                        confidence=path_strength,
                        causal_path=path,
                        impact_radius=impact_radius,
                        estimated_fix_time=fix_time,
                        remediation_actions=remediation
                    )
                    
                    root_causes.append(root_cause)
                    
                except nx.NetworkXNoPath:
                    continue
            
            # Sort by confidence descending
            root_causes.sort(key=lambda x: x.confidence, reverse=True)
            
            ROOT_CAUSE_FOUND.inc(len(root_causes))
            
        except Exception as e:
            logger.error(f"Error finding root causes: {e}")
        
        return root_causes[:5]  # return top 5
    
    def _estimate_fix_time(self, node: str, node_type: str) -> int:
        """Estimate time to fix based on node type"""
        estimates = {
            'service': 15,  # restart service
            'database': 30,  # database operations
            'infrastructure': 45,  # infrastructure changes
            'network': 20,  # network configuration
        }
        return estimates.get(node_type, 20)
    
    def _generate_remediation(self, node: str, node_type: str, path: List[str]) -> List[Dict]:
        """Generate remediation actions"""
        actions = []
        
        if node_type == 'service':
            actions.append({
                'type': 'restart_service',
                'target': node,
                'command': f'kubectl rollout restart deployment/{node}',
                'risk': 'LOW'
            })
            actions.append({
                'type': 'scale_up',
                'target': node,
                'command': f'kubectl scale deployment/{node} --replicas=3',
                'risk': 'LOW'
            })
        
        elif node_type == 'database':
            actions.append({
                'type': 'kill_long_queries',
                'target': node,
                'command': f'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE state = \'active\'',
                'risk': 'MEDIUM'
            })
        
        return actions

    def export_to_neo4j(self):
        """Export causal graph to Neo4j for visualization"""
        # TODO: Implement Neo4j export
        pass

# Global causal graph instance
causal_graph = CausalGraph()

@app.on_event("startup")
async def startup_event():
    """Initialize causal graph on startup.
    Telemetry sources (ClickHouse, service mesh) may not be available yet —
    failures are non-fatal: the graph starts empty and fills on the next hourly refresh.
    """
    logger.info("Initializing Causal AI Correlator...")
    try:
        await causal_graph.build_from_telemetry(lookback_hours=24)
    except Exception as e:
        logger.warning(
            f"Could not build causal graph at startup (telemetry unavailable): {e}. "
            "Graph will populate on next hourly refresh."
        )

    # Schedule periodic graph updates
    asyncio.create_task(periodic_graph_update())

async def periodic_graph_update():
    """Update causal graph every hour"""
    while True:
        await asyncio.sleep(3600)  # 1 hour
        logger.info("Updating causal graph...")
        try:
            await causal_graph.build_from_telemetry(lookback_hours=24)
        except Exception as e:
            logger.error(f"Failed to update causal graph: {e}")

@app.post("/analyze")
async def analyze_incident(incident: IncidentInput):
    """Perform causal analysis on an incident"""
    
    with CAUSAL_ANALYSIS_DURATION.time():
        try:
            # Find root causes
            root_causes = causal_graph.find_root_causes(
                symptom_node=incident.affected_services[0] if incident.affected_services else incident.symptom
            )
            
            if not root_causes:
                return {
                    'incident_id': incident.incident_id,
                    'analysis_type': 'causal',
                    'root_causes': [],
                    'confidence': 0.0,
                    'message': 'No causal relationships found in graph'
                }
            
            # Format response
            return {
                'incident_id': incident.incident_id,
                'analysis_type': 'causal',
                'root_causes': [
                    {
                        'node': rc.node,
                        'node_type': rc.node_type,
                        'confidence': rc.confidence,
                        'causal_path': ' → '.join(rc.causal_path),
                        'impact_radius': rc.impact_radius,
                        'estimated_fix_time_minutes': rc.estimated_fix_time,
                        'remediation_actions': rc.remediation_actions
                    }
                    for rc in root_causes
                ],
                'top_root_cause': {
                    'node': root_causes[0].node,
                    'confidence': root_causes[0].confidence,
                    'explanation': f"Causal analysis identified {root_causes[0].node} as the root cause with {root_causes[0].confidence:.0%} confidence. "
                                   f"This issue propagates through: {' → '.join(root_causes[0].causal_path)}",
                    'remediation': root_causes[0].remediation_actions[0] if root_causes[0].remediation_actions else None
                }
            }
            
        except Exception as e:
            logger.error(f"Analysis failed: {e}")
            raise HTTPException(status_code=500, detail=str(e))

@app.get("/graph")
async def get_graph():
    """Get current causal graph structure"""
    return {
        'nodes': list(causal_graph.graph.nodes(data=True)),
        'edges': [
            {
                'source': u,
                'target': v,
                'weight': data.get('weight'),
                'causal_strength': data.get('causal_strength'),
                'method': data.get('method')
            }
            for u, v, data in causal_graph.graph.edges(data=True)
        ],
        'stats': {
            'nodes': causal_graph.graph.number_of_nodes(),
            'edges': causal_graph.graph.number_of_edges(),
            'density': nx.density(causal_graph.graph)
        }
    }

@app.get("/health")
async def health():
    return {"status": "healthy", "graph_nodes": causal_graph.graph.number_of_nodes()}

@app.get("/metrics")
async def metrics():
    return generate_latest()

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8080)