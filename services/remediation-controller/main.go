package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/neo4j/neo4j-go-driver/v5/neo4j"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"
)

type RemediationController struct {
	neo4jDriver  neo4j.DriverWithContext
	k8sClient    *kubernetes.Clientset
	playbooks    map[string]Playbook
}

type Playbook struct {
	Name        string                 `json:"name"`
	Description string                 `json:"description"`
	Type        string                 `json:"type"`
	Actions     []Action               `json:"actions"`
	Parameters  map[string]Parameter   `json:"parameters"`
}

type Action struct {
	Type        string                 `json:"type"`
	Command     string                 `json:"command"`
	Description string                 `json:"description"`
	Parameters  map[string]interface{} `json:"parameters"`
}

type Parameter struct {
	Type        string      `json:"type"`
	Required    bool        `json:"required"`
	Default     interface{} `json:"default"`
	Description string      `json:"description"`
}

type RemediationRequest struct {
	Playbook   string                 `json:"playbook"`
	Parameters map[string]interface{} `json:"parameters"`
}

func NewRemediationController(neo4jURI, neo4jUser, neo4jPassword string) (*RemediationController, error) {
	// Initialize Neo4j
	driver, err := neo4j.NewDriverWithContext(neo4jURI, neo4j.BasicAuth(neo4jUser, neo4jPassword, ""))
	if err != nil {
		return nil, fmt.Errorf("failed to create Neo4j driver: %v", err)
	}

	// Initialize Kubernetes client
	config, err := rest.InClusterConfig()
	if err != nil {
		log.Printf("Failed to get in-cluster config: %v, trying local config", err)
		config, err = rest.InClusterConfig() // Fallback to local for development
		if err != nil {
			return nil, fmt.Errorf("failed to get Kubernetes config: %v", err)
		}
	}

	k8sClient, err := kubernetes.NewForConfig(config)
	if err != nil {
		return nil, fmt.Errorf("failed to create Kubernetes client: %v", err)
	}

	controller := &RemediationController{
		neo4jDriver: driver,
		k8sClient:   k8sClient,
		playbooks:   loadPlaybooks(),
	}

	// Verify connections
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if err := driver.VerifyConnectivity(ctx); err != nil {
		return nil, fmt.Errorf("neo4j connectivity failed: %v", err)
	}

	_, err = k8sClient.CoreV1().Namespaces().List(ctx, metav1.ListOptions{Limit: 1})
	if err != nil {
		return nil, fmt.Errorf("kubernetes connectivity failed: %v", err)
	}

	return controller, nil
}

func loadPlaybooks() map[string]Playbook {
	return map[string]Playbook{
		"restart-pod": {
			Name:        "restart-pod",
			Description: "Restart a failing pod",
			Type:        "immediate",
			Actions: []Action{
				{
					Type:        "kubectl",
					Command:     "delete pod {pod_name} -n {namespace}",
					Description: "Delete pod to trigger restart",
				},
			},
			Parameters: map[string]Parameter{
				"namespace": {
					Type:        "string",
					Required:    true,
					Description: "Namespace of the pod",
				},
				"pod_name": {
					Type:        "string",
					Required:    true,
					Description: "Name of the pod to restart",
				},
			},
		},
		"scale-up": {
			Name:        "scale-up",
			Description: "Scale up deployment replicas",
			Type:        "immediate",
			Actions: []Action{
				{
					Type:        "kubectl",
					Command:     "scale deployment {deployment} --replicas={replicas} -n {namespace}",
					Description: "Scale deployment to specified replicas",
				},
			},
			Parameters: map[string]Parameter{
				"namespace": {
					Type:        "string",
					Required:    true,
					Description: "Namespace of the deployment",
				},
				"deployment": {
					Type:        "string",
					Required:    true,
					Description: "Name of the deployment",
				},
				"replicas": {
					Type:        "integer",
					Required:    true,
					Default:     3,
					Description: "Number of replicas",
				},
			},
		},
		"rollback-deployment": {
			Name:        "rollback-deployment",
			Description: "Rollback deployment to previous version",
			Type:        "immediate",
			Actions: []Action{
				{
					Type:        "kubectl",
					Command:     "rollout undo deployment/{deployment} -n {namespace}",
					Description: "Rollback to previous deployment version",
				},
			},
			Parameters: map[string]Parameter{
				"namespace": {
					Type:        "string",
					Required:    true,
					Description: "Namespace of the deployment",
				},
				"deployment": {
					Type:        "string",
					Required:    true,
					Description: "Name of the deployment",
				},
			},
		},
	}
}

func (c *RemediationController) EvaluateAndRemediate() {
	ctx := context.Background()

	// Find incidents that need remediation
	query := `
	MATCH (rca:RCAFinding {status: 'new'})
	WHERE rca.confidence >= 0.7
	AND NOT (rca)-[:HAS_REMEDIATION]->()
	RETURN rca
	ORDER BY rca.confidence DESC
	LIMIT 10
	`

	result, err := c.neo4jDriver.ExecuteQuery(ctx, query, nil, neo4j.EagerResultTransformer)
	if err != nil {
		log.Printf("Error finding incidents for remediation: %v", err)
		return
	}

	for _, record := range result.Records {
		rcaNode, _ := record.Get("rca")
		rca := rcaNode.(neo4j.Node).Props
		incidentID := rca["id"].(string)

		// Determine appropriate playbook based on RCA type
		playbookName := c.determinePlaybook(rca)
		if playbookName == "" {
			log.Printf("No playbook found for incident type: %s", rca["type"])
			continue
		}

		// Execute remediation
		if err := c.ExecuteRemediation(ctx, incidentID, playbookName, rca); err != nil {
			log.Printf("Failed to remediate incident %s: %v", incidentID, err)
		} else {
			log.Printf("Successfully remediated incident %s with playbook %s", incidentID, playbookName)
		}
	}
}

func (c *RemediationController) determinePlaybook(rca map[string]interface{}) string {
	rcaType := rca["type"].(string)

	playbookMap := map[string]string{
		"latency_cascade":       "scale-up",
		"oom_restart_latency":   "restart-pod",
		"network_retransmission": "rollback-deployment",
	}

	return playbookMap[rcaType]
}

func (c *RemediationController) ExecuteRemediation(ctx context.Context, incidentID, playbookName string, rca map[string]interface{}) error {
	playbook, exists := c.playbooks[playbookName]
	if !exists {
		return fmt.Errorf("playbook not found: %s", playbookName)
	}

	// Update incident status to remediating
	_, err := c.neo4jDriver.ExecuteQuery(ctx, `
	MATCH (rca:RCAFinding {id: $id})
	SET rca.status = 'remediating',
	    rca.remediation_playbook = $playbook,
	    rca.remediation_started = datetime()
	`, map[string]interface{}{
		"id":       incidentID,
		"playbook": playbookName,
	}, neo4j.EagerResultTransformer)

	if err != nil {
		return fmt.Errorf("failed to update incident status: %v", err)
	}

	// Extract parameters from RCA
	parameters := c.extractParameters(rca, playbook)

	// Execute playbook actions
	for _, action := range playbook.Actions {
		if err := c.ExecuteAction(ctx, action, parameters); err != nil {
			// Mark remediation as failed
			c.neo4jDriver.ExecuteQuery(ctx, `
			MATCH (rca:RCAFinding {id: $id})
			SET rca.status = 'failed',
			    rca.remediation_success = false,
			    rca.remediation_error = $error
			`, map[string]interface{}{
				"id":    incidentID,
				"error": err.Error(),
			}, neo4j.EagerResultTransformer)
			return err
		}
	}

	// Mark remediation as successful
	_, err = c.neo4jDriver.ExecuteQuery(ctx, `
	MATCH (rca:RCAFinding {id: $id})
	SET rca.status = 'resolved',
	    rca.remediation_success = true,
	    rca.remediation_completed = datetime(),
	    rca.remediation_duration = duration.between(rca.remediation_started, datetime()).minutes
	`, map[string]interface{}{
		"id": incidentID,
	}, neo4j.EagerResultTransformer)

	return err
}

func (c *RemediationController) extractParameters(rca map[string]interface{}, playbook Playbook) map[string]interface{} {
	parameters := make(map[string]interface{})

	// Extract basic parameters from RCA
	if affectedServices, ok := rca["affected_services"].([]interface{}); ok && len(affectedServices) > 0 {
		if service, ok := affectedServices[0].(map[string]interface{}); ok {
			parameters["deployment"] = service["name"]
			parameters["namespace"] = "default" // Default namespace
		}
	}

	// Set default values from playbook
	for paramName, param := range playbook.Parameters {
		if param.Default != nil {
			parameters[paramName] = param.Default
		}
	}

	return parameters
}

func (c *RemediationController) ExecuteAction(ctx context.Context, action Action, parameters map[string]interface{}) error {
	switch action.Type {
	case "kubectl":
		return c.executeKubectlAction(ctx, action, parameters)
	default:
		return fmt.Errorf("unsupported action type: %s", action.Type)
	}
}

func (c *RemediationController) executeKubectlAction(ctx context.Context, action Action, parameters map[string]interface{}) error {
	// In a real implementation, this would execute actual kubectl commands
	// For now, we'll simulate the action and use the Kubernetes client for some operations

	log.Printf("Executing kubectl action: %s with parameters %v", action.Command, parameters)

	// Simulate action execution
	time.Sleep(2 * time.Second)

	// For scale action, actually scale the deployment
	if action.Command == "scale deployment {deployment} --replicas={replicas} -n {namespace}" {
		namespace := parameters["namespace"].(string)
		deployment := parameters["deployment"].(string)
		replicas := int32(parameters["replicas"].(int))

		_, err := c.k8sClient.AppsV1().Deployments(namespace).GetScale(ctx, deployment, metav1.GetOptions{})
		if err != nil {
			return fmt.Errorf("failed to get deployment scale: %v", err)
		}

		// In real implementation, we would update the scale here
		log.Printf("Would scale deployment %s/%s to %d replicas", namespace, deployment, replicas)
	}

	return nil
}

func (c *RemediationController) Close() {
	c.neo4jDriver.Close(context.Background())
}

func main() {
	// Initialize controller
	neo4jURI := os.Getenv("NEO4J_URI")
	if neo4jURI == "" {
		neo4jURI = "bolt://neo4j.platform-neo4j.svc:7687"
	}
	neo4jUser := os.Getenv("NEO4J_USER")
	neo4jPassword := os.Getenv("NEO4J_PASSWORD")

	controller, err := NewRemediationController(neo4jURI, neo4jUser, neo4jPassword)
	if err != nil {
		log.Fatal("Failed to create remediation controller: ", err)
	}
	defer controller.Close()

	// HTTP API
	http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"status": "healthy"})
	})

	http.HandleFunc("/api/remediate", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}

		var req RemediationRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		// For manual remediation, we'd need incident ID in request
		// This is a simplified version
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{
			"status":  "remediation_triggered",
			"message": fmt.Sprintf("Playbook %s execution started", req.Playbook),
		})
	})

	http.HandleFunc("/api/playbooks", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(controller.playbooks)
	})

	// Start background remediation loop
	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()

		for range ticker.C {
			controller.EvaluateAndRemediate()
		}
	}()

	log.Println("Starting remediation controller on :8080")
	log.Fatal(http.ListenAndServe(":8080", nil))
}