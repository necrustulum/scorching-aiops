import json
import logging
import asyncio
from datetime import datetime
from typing import Dict, List
import aiohttp
from neo4j import GraphDatabase

logger = logging.getLogger(__name__)

class TetragonIntegration:
    def __init__(self, neo4j_uri: str, neo4j_user: str, neo4j_password: str):
        self.neo4j_driver = GraphDatabase.driver(
            neo4j_uri, 
            auth=(neo4j_user, neo4j_password)
        )
        self.tetragon_url = "http://tetragon.platform-tetragon.svc:2115"
        
    async def process_tetragon_events(self):
        """Process real-time Tetragon events"""
        async with aiohttp.ClientSession() as session:
            async with session.get(f"{self.tetragon_url}/api/v1/events") as response:
                async for line in response.content:
                    if line:
                        try:
                            event = json.loads(line.decode('utf-8'))
                            await self._process_single_event(event)
                        except json.JSONDecodeError as e:
                            logger.warning(f"Failed to parse Tetragon event: {e}")
                            
    async def _process_single_event(self, event: Dict):
        """Process a single Tetragon event"""
        event_type = event.get('type')
        
        if event_type == 'process_exec':
            await self._process_exec_event(event)
        elif event_type == 'process_exit':
            await self._process_exit_event(event)
        elif event_type == 'process_kprobe':
            await self._process_kprobe_event(event)
        elif event_type == 'process_tracepoint':
            await self._process_tracepoint_event(event)
            
    async def _process_exec_event(self, event: Dict):
        """Process process execution event"""
        process_exec = event.get('process_exec', {})
        process = process_exec.get('process', {})
        k8s = process_exec.get('k8s', {})
        
        ebpf_event = {
            'event_type': 'process_exec',
            'timestamp': datetime.now().isoformat(),
            'process': {
                'executable': process.get('binary', ''),
                'pid': process.get('pid', 0),
                'parent_pid': process.get('parent', {}).get('pid', 0)
            },
            'k8s': {
                'namespace': k8s.get('namespace', ''),
                'pod_name': k8s.get('pod_name', ''),
                'container': k8s.get('container', {})
            },
            'arguments': process_exec.get('arguments', [])
        }
        
        # Store in Neo4j
        with self.neo4j_driver.session() as session:
            session.run("""
            MERGE (p:Process {pid: $pid, executable: $executable})
            SET p.pod_name = $pod_name,
                p.namespace = $namespace,
                p.last_seen = datetime(),
                p.arguments = $arguments
            MERGE (pod:Pod {name: $pod_name, namespace: $namespace})
            MERGE (p)-[r:RUNS_IN]->(pod)
            """, 
            pid=ebpf_event['process']['pid'],
            executable=ebpf_event['process']['executable'],
            pod_name=ebpf_event['k8s']['pod_name'],
            namespace=ebpf_event['k8s']['namespace'],
            arguments=ebpf_event['arguments']
            )
            
        # Send to correlator
        await self._send_to_correlator(ebpf_event)
        
    async def _process_kprobe_event(self, event: Dict):
        """Process kernel probe events (file operations, network, etc.)"""
        process_kprobe = event.get('process_kprobe', {})
        process = process_kprobe.get('process', {})
        function_name = process_kprobe.get('function_name', '')
        
        ebpf_event = {
            'event_type': f'kprobe_{function_name}',
            'timestamp': datetime.now().isoformat(),
            'process': {
                'executable': process.get('binary', ''),
                'pid': process.get('pid', 0)
            },
            'function_name': function_name,
            'args': process_kprobe.get('args', [])
        }
        
        # Special handling for specific function types
        if function_name == 'security_file_open':
            await self._process_file_open_event(ebpf_event)
        elif function_name == 'tcp_connect':
            await self._process_tcp_connect_event(ebpf_event)
            
        await self._send_to_correlator(ebpf_event)
        
    async def _process_file_open_event(self, event: Dict):
        """Process file open events"""
        filename = None
        for arg in event.get('args', []):
            if arg.get('file_arg', {}).get('path', ''):
                filename = arg['file_arg']['path']
                break
                
        if filename and any(sensitive in filename for sensitive in ['/etc/passwd', '/etc/shadow', '.ssh', 'secret']):
            # Potential security event
            with self.neo4j_driver.session() as session:
                session.run("""
                MATCH (p:Process {pid: $pid})
                CREATE (e:SecurityEvent {
                    type: 'sensitive_file_access',
                    filename: $filename,
                    timestamp: datetime(),
                    severity: 'high'
                })
                CREATE (p)-[r:TRIGGERED]->(e)
                """, 
                pid=event['process']['pid'],
                filename=filename
                )
                
    async def _process_tcp_connect_event(self, event: Dict):
        """Process TCP connection events"""
        destination_ip = None
        destination_port = None
        
        for arg in event.get('args', []):
            if arg.get('sock_arg', {}):
                sock_arg = arg['sock_arg']
                destination_ip = sock_arg.get('daddr', '')
                destination_port = sock_arg.get('dport', 0)
                break
                
        ebpf_event = {
            'event_type': 'tcp_connect',
            'timestamp': datetime.now().isoformat(),
            'process': event['process'],
            'destination': {
                'ip': destination_ip,
                'port': destination_port
            }
        }
        
        with self.neo4j_driver.session() as session:
            session.run("""
            MATCH (p:Process {pid: $pid})
            MERGE (conn:NetworkConnection {
                src_ip: $src_ip,
                dst_ip: $dst_ip,
                dst_port: $dst_port
            })
            SET conn.last_seen = datetime()
            MERGE (p)-[r:INITIATED]->(conn)
            """,
            pid=event['process']['pid'],
            src_ip="",  # Would come from event data
            dst_ip=destination_ip,
            dst_port=destination_port
            )
            
    async def _send_to_correlator(self, ebpf_event: Dict):
        """Send eBPF event to correlator service"""
        try:
            async with aiohttp.ClientSession() as session:
                await session.post(
                    "http://aiops-correlator.platform-correlator.svc:8000/v1/ebpf-event",
                    json=ebpf_event,
                    timeout=aiohttp.ClientTimeout(total=5)
                )
        except Exception as e:
            logger.error(f"Failed to send eBPF event to correlator: {e}")

# Background task to run Tetragon integration
async def run_tetragon_integration():
    integration = TetragonIntegration(
        neo4j_uri=os.getenv('NEO4J_URI', 'bolt://neo4j:7687'),
        neo4j_user=os.getenv('NEO4J_USER', 'neo4j'),
        neo4j_password=os.getenv('NEO4J_PASSWORD', 'password')
    )
    
    while True:
        try:
            await integration.process_tetragon_events()
        except Exception as e:
            logger.error(f"Tetragon integration error: {e}")
            await asyncio.sleep(10)