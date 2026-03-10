# =============================================================================
# ПУТЬ: apps/agent/security-agent/main.py
# =============================================================================

"""
Security Agent - eBPF-based anomaly detection and auto-remediation
Integrates with Tetragon for runtime security enforcement
"""
import asyncio
import logging
import json
from datetime import datetime, timedelta
from typing import Dict, List, Optional
from enum import Enum
from dataclasses import dataclass
from collections import defaultdict, deque

from fastapi import FastAPI, HTTPException, BackgroundTasks
from pydantic import BaseModel
from prometheus_client import Counter, Histogram, Gauge, generate_latest
import httpx

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="Security Agent")

# Metrics
SECURITY_EVENTS = Counter('security_events_total', 'Total security events', ['severity', 'type'])
AUTO_REMEDIATED = Counter('auto_remediated_total', 'Number of auto-remediated threats', ['action'])
DETECTION_DURATION = Histogram('detection_duration_seconds', 'Time spent on threat detection')
ACTIVE_THREATS = Gauge('active_threats', 'Number of active threats')

# Configuration
TETRAGON_URL = "http://tetragon.kube-system:2112"
REMEDIATION_CONTROLLER_URL = "http://remediation-controller.platform-remediation-controller:8080"
GOVERNANCE_AGENT_URL = "http://governance-agent.platform-ml:8080"

class ThreatSeverity(str, Enum):
    CRITICAL = "CRITICAL"  # Immediate threat, auto-remediate
    HIGH = "HIGH"          # Serious threat, alert + auto-remediate
    MEDIUM = "MEDIUM"      # Suspicious activity, alert
    LOW = "LOW"            # Informational

class ThreatType(str, Enum):
    PRIVILEGE_ESCALATION = "privilege_escalation"
    LATERAL_MOVEMENT = "lateral_movement"
    DATA_EXFILTRATION = "data_exfiltration"
    CRYPTO_MINING = "crypto_mining"
    SUSPICIOUS_PROCESS = "suspicious_process"
    FILE_ACCESS_VIOLATION = "file_access_violation"
    NETWORK_ANOMALY = "network_anomaly"

class RemediationAction(str, Enum):
    KILL_PROCESS = "kill_process"
    BLOCK_NETWORK = "block_network"
    ISOLATE_POD = "isolate_pod"
    SCALE_DOWN = "scale_down"
    ALERT_ONLY = "alert_only"

@dataclass
class ThreatEvent:
    """Security threat event from eBPF"""
    timestamp: datetime
    pod_name: str
    namespace: str
    container_name: str
    threat_type: ThreatType
    severity: ThreatSeverity
    details: Dict
    remediation_action: RemediationAction

class SecurityEventInput(BaseModel):
    """Incoming security event from Tetragon"""
    timestamp: str
    pod_name: str
    namespace: str
    process_name: str
    syscall: Optional[str] = None
    file_path: Optional[str] = None
    network_dest: Optional[str] = None
    command: Optional[str] = None

class ThreatDetector:
    """Detects security threats from eBPF events"""
    
    def __init__(self):
        # Track recent events per pod for pattern detection
        self.event_history = defaultdict(lambda: deque(maxlen=100))
        
        # Known malicious patterns
        self.malicious_binaries = [
            "/tmp/nc", "/tmp/ncat", "/tmp/socat",  # Network tools in /tmp
            "xmrig", "minerd", "cpuminer",         # Crypto miners
            ".ssh/authorized_keys",                # SSH key manipulation
        ]
        
        self.suspicious_syscalls = [
            "ptrace",         # Process injection
            "mount",          # Container escape
            "unshare",        # Namespace manipulation
            "setuid",         # Privilege escalation
        ]
        
        self.sensitive_files = [
            "/etc/shadow",
            "/etc/passwd",
            "/root/.ssh/",
            "/var/run/secrets/kubernetes.io/serviceaccount/token"
        ]
    
    async def analyze_event(self, event: SecurityEventInput) -> Optional[ThreatEvent]:
        """Analyze eBPF event for threats"""
        
        pod_key = f"{event.namespace}/{event.pod_name}"
        
        # Add to history
        self.event_history[pod_key].append(event)
        
        # Run detection rules
        threat = None
        
        # Rule 1: Crypto mining detection
        if threat is None:
            threat = self._detect_crypto_mining(event)
        
        # Rule 2: Privilege escalation
        if threat is None:
            threat = self._detect_privilege_escalation(event)
        
        # Rule 3: Lateral movement
        if threat is None:
            threat = self._detect_lateral_movement(event, pod_key)
        
        # Rule 4: Data exfiltration
        if threat is None:
            threat = self._detect_data_exfiltration(event)
        
        # Rule 5: Suspicious file access
        if threat is None:
            threat = self._detect_file_violations(event)
        
        return threat
    
    def _detect_crypto_mining(self, event: SecurityEventInput) -> Optional[ThreatEvent]:
        """Detect crypto mining activity"""
        
        # Check for known miner binaries
        if event.process_name and any(miner in event.process_name.lower() for miner in ["xmrig", "minerd", "cpuminer"]):
            return ThreatEvent(
                timestamp=datetime.fromisoformat(event.timestamp),
                pod_name=event.pod_name,
                namespace=event.namespace,
                container_name="",
                threat_type=ThreatType.CRYPTO_MINING,
                severity=ThreatSeverity.CRITICAL,
                details={
                    "process": event.process_name,
                    "description": "Known cryptocurrency miner detected"
                },
                remediation_action=RemediationAction.KILL_PROCESS
            )
        
        # Check for high CPU process with network to mining pools
        if event.network_dest and any(pool in event.network_dest for pool in ["pool.supportxmr", "moneroocean", "nanopool"]):
            return ThreatEvent(
                timestamp=datetime.fromisoformat(event.timestamp),
                pod_name=event.pod_name,
                namespace=event.namespace,
                container_name="",
                threat_type=ThreatType.CRYPTO_MINING,
                severity=ThreatSeverity.CRITICAL,
                details={
                    "process": event.process_name,
                    "destination": event.network_dest,
                    "description": "Connection to known mining pool detected"
                },
                remediation_action=RemediationAction.BLOCK_NETWORK
            )
        
        return None
    
    def _detect_privilege_escalation(self, event: SecurityEventInput) -> Optional[ThreatEvent]:
        """Detect privilege escalation attempts"""
        
        # Suspicious syscalls
        if event.syscall in self.suspicious_syscalls:
            return ThreatEvent(
                timestamp=datetime.fromisoformat(event.timestamp),
                pod_name=event.pod_name,
                namespace=event.namespace,
                container_name="",
                threat_type=ThreatType.PRIVILEGE_ESCALATION,
                severity=ThreatSeverity.HIGH,
                details={
                    "syscall": event.syscall,
                    "process": event.process_name,
                    "description": f"Suspicious syscall {event.syscall} detected - potential privilege escalation"
                },
                remediation_action=RemediationAction.KILL_PROCESS
            )
        
        # setuid binaries executed from /tmp
        if event.file_path and "/tmp/" in event.file_path and event.command and "chmod +s" in event.command:
            return ThreatEvent(
                timestamp=datetime.fromisoformat(event.timestamp),
                pod_name=event.pod_name,
                namespace=event.namespace,
                container_name="",
                threat_type=ThreatType.PRIVILEGE_ESCALATION,
                severity=ThreatSeverity.CRITICAL,
                details={
                    "file": event.file_path,
                    "command": event.command,
                    "description": "Setuid binary created in /tmp - privilege escalation attempt"
                },
                remediation_action=RemediationAction.ISOLATE_POD
            )
        
        return None
    
    def _detect_lateral_movement(self, event: SecurityEventInput, pod_key: str) -> Optional[ThreatEvent]:
        """Detect lateral movement (SSH, kubectl, etc.)"""
        
        # SSH connections from pod
        if event.network_dest and ":22" in event.network_dest:
            return ThreatEvent(
                timestamp=datetime.fromisoformat(event.timestamp),
                pod_name=event.pod_name,
                namespace=event.namespace,
                container_name="",
                threat_type=ThreatType.LATERAL_MOVEMENT,
                severity=ThreatSeverity.HIGH,
                details={
                    "destination": event.network_dest,
                    "process": event.process_name,
                    "description": "SSH connection from container - potential lateral movement"
                },
                remediation_action=RemediationAction.BLOCK_NETWORK
            )
        
        # kubectl exec from pod (potential container escape)
        if event.process_name == "kubectl" and event.command and "exec" in event.command:
            return ThreatEvent(
                timestamp=datetime.fromisoformat(event.timestamp),
                pod_name=event.pod_name,
                namespace=event.namespace,
                container_name="",
                threat_type=ThreatType.LATERAL_MOVEMENT,
                severity=ThreatSeverity.CRITICAL,
                details={
                    "command": event.command,
                    "description": "kubectl exec from container - likely container escape attempt"
                },
                remediation_action=RemediationAction.ISOLATE_POD
            )
        
        return None
    
    def _detect_data_exfiltration(self, event: SecurityEventInput) -> Optional[ThreatEvent]:
        """Detect data exfiltration attempts"""
        
        # Large outbound data transfer
        # (In real implementation, track bytes per connection)
        
        # Accessing service account tokens
        if event.file_path and "serviceaccount/token" in event.file_path:
            if event.process_name not in ["kubelet", "kube-proxy"]:  # Legitimate readers
                return ThreatEvent(
                    timestamp=datetime.fromisoformat(event.timestamp),
                    pod_name=event.pod_name,
                    namespace=event.namespace,
                    container_name="",
                    threat_type=ThreatType.DATA_EXFILTRATION,
                    severity=ThreatSeverity.CRITICAL,
                    details={
                        "file": event.file_path,
                        "process": event.process_name,
                        "description": "Service account token accessed by suspicious process"
                    },
                    remediation_action=RemediationAction.ISOLATE_POD
                )
        
        return None
    
    def _detect_file_violations(self, event: SecurityEventInput) -> Optional[ThreatEvent]:
        """Detect unauthorized file access"""
        
        if event.file_path:
            for sensitive_file in self.sensitive_files:
                if sensitive_file in event.file_path:
                    return ThreatEvent(
                        timestamp=datetime.fromisoformat(event.timestamp),
                        pod_name=event.pod_name,
                        namespace=event.namespace,
                        container_name="",
                        threat_type=ThreatType.FILE_ACCESS_VIOLATION,
                        severity=ThreatSeverity.HIGH,
                        details={
                            "file": event.file_path,
                            "process": event.process_name,
                            "description": f"Unauthorized access to sensitive file: {sensitive_file}"
                        },
                        remediation_action=RemediationAction.KILL_PROCESS
                    )
        
        return None

class AutoRemediation:
    """Executes auto-remediation actions"""
    
    async def remediate(self, threat: ThreatEvent) -> bool:
        """Execute remediation action"""
        
        logger.warning(
            f"AUTO-REMEDIATING: {threat.threat_type.value} in {threat.namespace}/{threat.pod_name} "
            f"with action {threat.remediation_action.value}"
        )
        
        # Build remediation plan
        plan = self._build_remediation_plan(threat)
        
        # Check with Governance Agent first
        governance_approved = await self._check_governance(plan)
        
        if not governance_approved:
            logger.error(f"Governance rejected remediation for {threat.pod_name}")
            return False
        
        # Execute remediation
        success = await self._execute_remediation(plan)
        
        if success:
            AUTO_REMEDIATED.labels(action=threat.remediation_action.value).inc()
            logger.info(f"Successfully remediated threat in {threat.namespace}/{threat.pod_name}")
        else:
            logger.error(f"Failed to remediate threat in {threat.namespace}/{threat.pod_name}")
        
        return success
    
    def _build_remediation_plan(self, threat: ThreatEvent) -> Dict:
        """Build remediation plan based on threat"""
        
        if threat.remediation_action == RemediationAction.KILL_PROCESS:
            return {
                "action": "kill_process",
                "target": f"{threat.namespace}/{threat.pod_name}",
                "process": threat.details.get("process"),
                "reason": threat.details.get("description")
            }
        
        elif threat.remediation_action == RemediationAction.ISOLATE_POD:
            return {
                "action": "isolate_pod",
                "target": f"{threat.namespace}/{threat.pod_name}",
                "method": "network_policy",
                "reason": threat.details.get("description")
            }
        
        elif threat.remediation_action == RemediationAction.BLOCK_NETWORK:
            return {
                "action": "block_network",
                "target": f"{threat.namespace}/{threat.pod_name}",
                "destination": threat.details.get("destination"),
                "reason": threat.details.get("description")
            }
        
        elif threat.remediation_action == RemediationAction.SCALE_DOWN:
            return {
                "action": "scale_down",
                "target": f"{threat.namespace}/{threat.pod_name}",
                "replicas": 0,
                "reason": threat.details.get("description")
            }
        
        return {"action": "alert_only"}
    
    async def _check_governance(self, plan: Dict) -> bool:
        """Check with Governance Agent"""
        
        try:
            async with httpx.AsyncClient() as client:
                response = await client.post(
                    f"{GOVERNANCE_AGENT_URL}/review",
                    json={
                        "plan_id": f"security-{datetime.now().timestamp()}",
                        "service": plan["target"],
                        "remediation_plan": json.dumps(plan),
                        "requester": "security-agent"
                    },
                    timeout=10.0
                )
                
                if response.status_code == 200:
                    result = response.json()
                    return result.get("approved", False)
                else:
                    logger.warning("Governance check failed, denying remediation")
                    return False
        except Exception as e:
            logger.error(f"Governance check error: {e}, denying remediation")
            return False
    
    async def _execute_remediation(self, plan: Dict) -> bool:
        """Execute remediation via Remediation Controller"""
        
        try:
            async with httpx.AsyncClient() as client:
                response = await client.post(
                    f"{REMEDIATION_CONTROLLER_URL}/execute",
                    json=plan,
                    timeout=30.0
                )
                
                return response.status_code == 200
        except Exception as e:
            logger.error(f"Remediation execution error: {e}")
            return False

# Global instances
detector = ThreatDetector()
remediator = AutoRemediation()

# Active threats tracking
active_threats = []

@app.post("/event")
async def handle_security_event(event: SecurityEventInput, background_tasks: BackgroundTasks):
    """Handle incoming security event from Tetragon"""
    
    with DETECTION_DURATION.time():
        try:
            # Analyze event
            threat = await detector.analyze_event(event)
            
            if threat:
                SECURITY_EVENTS.labels(
                    severity=threat.severity.value,
                    type=threat.threat_type.value
                ).inc()
                
                # Add to active threats
                active_threats.append(threat)
                ACTIVE_THREATS.set(len(active_threats))
                
                logger.warning(
                    f"THREAT DETECTED: {threat.threat_type.value} ({threat.severity.value}) "
                    f"in {threat.namespace}/{threat.pod_name}"
                )
                
                # Auto-remediate CRITICAL threats immediately
                if threat.severity == ThreatSeverity.CRITICAL:
                    background_tasks.add_task(remediator.remediate, threat)
                
                return {
                    "threat_detected": True,
                    "threat_type": threat.threat_type.value,
                    "severity": threat.severity.value,
                    "remediation_action": threat.remediation_action.value,
                    "auto_remediated": threat.severity == ThreatSeverity.CRITICAL
                }
            else:
                return {
                    "threat_detected": False,
                    "message": "Event appears benign"
                }
                
        except Exception as e:
            logger.error(f"Event handling failed: {e}")
            raise HTTPException(status_code=500, detail=str(e))

@app.get("/threats")
async def list_threats():
    """List active threats"""
    return {
        "active_threats": [
            {
                "timestamp": threat.timestamp.isoformat(),
                "pod": f"{threat.namespace}/{threat.pod_name}",
                "type": threat.threat_type.value,
                "severity": threat.severity.value,
                "details": threat.details
            }
            for threat in active_threats[-20:]  # last 20
        ],
        "count": len(active_threats)
    }

@app.get("/health")
async def health():
    return {"status": "healthy", "active_threats": len(active_threats)}

@app.get("/metrics")
async def metrics():
    return generate_latest()

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8080)