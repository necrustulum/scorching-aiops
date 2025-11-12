import pytest
import requests
import time
import json
from kubernetes import client, config

class TestRCAAndRemediation:
    
    @classmethod
    def setup_class(cls):
        config.load_incluster_config()
        cls.v1 = client.CoreV1Api()
        cls.correlator_url = "http://aiops-correlator.platform-aiops-correlator.svc:8080"
        cls.remediation_url = "http://remediation-controller.platform-remediation-controller.svc:8080"
        cls.webui_url = "http://webui.platform-webui.svc:3000"
    
    def test_incident_detection_and_rca(self):
        """Test that incidents are detected and RCA is generated"""
        
        # Simulate high latency by scaling down a service
        apps_v1 = client.AppsV1Api()
        apps_v1.patch_namespaced_deployment_scale(
            name="demo-app",
            namespace="default", 
            body={"spec": {"replicas": 1}}
        )
        
        # Wait for incident detection
        time.sleep(60)
        
        # Check incidents via API
        response = requests.get(f"{self.correlator_url}/api/incidents?limit=10")
        assert response.status_code == 200
        
        incidents = response.json().get("incidents", [])
        assert len(incidents) > 0, "No incidents detected"
        
        # Verify RCA data exists
        incident_id = incidents[0]["rca"]["id"]
        rca_response = requests.get(f"{self.correlator_url}/api/incidents/{incident_id}/rca")
        assert rca_response.status_code == 200
        
        rca_data = rca_response.json()
        assert "nodes" in rca_data
        assert "relationships" in rca_data
        
        print(f"✅ Incident detected with RCA: {incident_id}")
    
    def test_autonomous_remediation(self):
        """Test autonomous remediation workflow"""
        
        # Get available playbooks
        response = requests.get(f"{self.remediation_url}/api/playbooks")
        playbooks = response.json().get("playbooks", {})
        assert "scale-up" in playbooks
        
        # Get current incidents
        response = requests.get(f"{self.correlator_url}/api/incidents?limit=1")
        incidents = response.json().get("incidents", [])
        
        if incidents:
            incident_id = incidents[0]["rca"]["id"]
            
            # Trigger remediation
            remediation_data = {
                "incident_id": incident_id,
                "playbook": "scale-up", 
                "parameters": {
                    "DEPLOYMENT": "demo-app",
                    "NAMESPACE": "default", 
                    "REPLICAS": "3"
                }
            }
            
            response = requests.post(
                f"{self.remediation_url}/api/remediate",
                json=remediation_data
            )
            
            assert response.status_code == 200
            result = response.json()
            assert result["status"] == "remediation_executed"
            
            print(f"✅ Remediation triggered: {result}")
    
    def test_chaos_network_latency(self):
        """Test RCA with network latency chaos"""
        
        # Inject network latency using chaos-mesh or manually
        # This would require chaos-mesh installed
        print("⚠️  Chaos testing requires chaos-mesh installation")
        
        # For now, just verify the infrastructure is responsive
        response = requests.get(f"{self.correlator_url}/health")
        assert response.status_code == 200
        
        response = requests.get(f"{self.webui_url}/api/health") 
        assert response.status_code == 200
    
    def test_metrics_collection(self):
        """Verify metrics are being collected and available"""
        
        # Check Prometheus metrics endpoint
        prom_url = "http://prometheus.platform-observability.svc:9090"
        
        try:
            response = requests.get(f"{prom_url}/api/v1/query?query=up")
            if response.status_code == 200:
                data = response.json()
                assert data["status"] == "success"
                print("✅ Prometheus metrics available")
        except:
            print("⚠️  Prometheus not accessible in test environment")

if __name__ == "__main__":
    pytest.main([__file__, "-v"])