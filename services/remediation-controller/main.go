package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"time"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"
)

type RemediationRequest struct {
	IncidentID  string            `json:"incident_id"`
	Playbook    string            `json:"playbook"`
	Parameters  map[string]string `json:"parameters"`
	TriggeredBy string            `json:"triggered_by"`
}

type Playbook struct {
	Name        string   `json:"name"`
	Description string   `json:"description"`
	Actions     []Action `json:"actions"`
}

type Action struct {
	Type        string            `json:"type"`
	Command     string            `json:"command"`
	Description string            `json:"description"`
	Parameters  map[string]string `json:"parameters"`
}

type RemediationController struct {
	clientset *kubernetes.Clientset
	playbooks map[string]Playbook
}

func NewRemediationController() (*RemediationController, error) {
	config, err := rest.InClusterConfig()
	if err != nil {
		return nil, fmt.Errorf("failed to get in-cluster config: %v", err)
	}

	clientset, err := kubernetes.NewForConfig(config)
	if err != nil {
		return nil, fmt.Errorf("failed to create clientset: %v", err)
	}

	playbooks := map[string]Playbook{
		"restart-pod": {
			Name:        "restart-pod",
			Description: "Restart failing pod",
			Actions: []Action{
				{
					Type:        "kubectl",
					Command:     "delete pod {POD_NAME} -n {NAMESPACE}",
					Description: "Delete pod to trigger restart",
					Parameters: map[string]string{
						"POD_NAME":  "",
						"NAMESPACE": "",
					},
				},
			},
		},
		"scale-up": {
			Name:        "scale-up",
			Description: "Scale up deployment",
			Actions: []Action{
				{
					Type:        "kubectl",
					Command:     "scale deployment {DEPLOYMENT} --replicas={REPLICAS} -n {NAMESPACE}",
					Description: "Scale up deployment replicas",
					Parameters: map[string]string{
						"DEPLOYMENT": "",
						"NAMESPACE":  "",
						"REPLICAS":   "",
					},
				},
			},
		},
		"rollback-deployment": {
			Name:        "rollback-deployment",
			Description: "Rollback failed deployment",
			Actions: []Action{
				{
					Type:        "kubectl",
					Command:     "rollout undo deployment/{DEPLOYMENT} -n {NAMESPACE}",
					Description: "Rollback to previous deployment version",
					Parameters: map[string]string{
						"DEPLOYMENT": "",
						"NAMESPACE":  "",
					},
				},
			},
		},
	}

	return &RemediationController{
		clientset: clientset,
		playbooks: playbooks,
	}, nil
}

func (c *RemediationController) ExecutePlaybook(playbookName string, params map[string]string) error {
	playbook, exists := c.playbooks[playbookName]
	if !exists {
		return fmt.Errorf("playbook not found: %s", playbookName)
	}

	for _, action := range playbook.Actions {
		switch action.Type {
		case "kubectl":
			if err := c.executeKubectlAction(action, params); err != nil {
				return fmt.Errorf("failed to execute kubectl action: %v", err)
			}
		default:
			return fmt.Errorf("unsupported action type: %s", action.Type)
		}
	}

	return nil
}

func (c *RemediationController) executeKubectlAction(action Action, params map[string]string) error {
	// Expand parameters in command
	command := action.Command
	for key, value := range params {
		placeholder := "{" + key + "}"
		command = replaceAll(command, placeholder, value)
	}

	log.Printf("Executing kubectl action: %s", command)

	// Parse the command (simplified implementation)
	// In production, use a proper command parser or the Kubernetes client
	switch {
	case contains(command, "delete pod"):
		// Extract pod name and namespace
		var podName, namespace string
		fmt.Sscanf(command, "delete pod %s -n %s", &podName, &namespace)
		
		return c.clientset.CoreV1().Pods(namespace).Delete(
			context.Background(), 
			podName, 
			metav1.DeleteOptions{},
		)
		
	case contains(command, "scale deployment"):
		// Extract deployment, replicas, and namespace
		var deployment, namespace string
		var replicas int32
		fmt.Sscanf(command, "scale deployment %s --replicas=%d -n %s", &deployment, &replicas, &namespace)
		
		scale, err := c.clientset.AppsV1().Deployments(namespace).GetScale(
			context.Background(), 
			deployment, 
			metav1.GetOptions{},
		)
		if err != nil {
			return err
		}
		
		scale.Spec.Replicas = replicas
		_, err = c.clientset.AppsV1().Deployments(namespace).UpdateScale(
			context.Background(), 
			deployment, 
			scale, 
			metav1.UpdateOptions{},
		)
		return err
		
	case contains(command, "rollout undo"):
		// Extract deployment and namespace
		var deployment, namespace string
		fmt.Sscanf(command, "rollout undo deployment/%s -n %s", &deployment, &namespace)
		
		_, err := c.clientset.AppsV1().Deployments(namespace).Rollback(
			context.Background(),
			&metav1.RollbackConfig{Revision: 0},
			metav1.CreateOptions{},
		)
		return err
	}

	return fmt.Errorf("unsupported kubectl command: %s", command)
}

func replaceAll(s, old, new string) string {
	// Simple string replacement
	result := s
	for {
		newResult := replaceFirst(result, old, new)
		if newResult == result {
			break
		}
		result = newResult
	}
	return result
}

func replaceFirst(s, old, new string) string {
	if idx := findIndex(s, old); idx != -1 {
		return s[:idx] + new + s[idx+len(old):]
	}
	return s
}

func findIndex(s, substr string) int {
	for i := 0; i <= len(s)-len(substr); i++ {
		if s[i:i+len(substr)] == substr {
			return i
		}
	}
	return -1
}

func contains(s, substr string) bool {
	return findIndex(s, substr) != -1
}

func (c *RemediationController) GetPlaybooks() map[string]Playbook {
	return c.playbooks
}

func main() {
	controller, err := NewRemediationController()
	if err != nil {
		log.Fatal("Failed to create remediation controller: ", err)
	}

	http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"status": "healthy"})
	})

	http.HandleFunc("/api/playbooks", func(w http.ResponseWriter, r *http.Request) {
		playbooks := controller.GetPlaybooks()
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]interface{}{
			"playbooks": playbooks,
		})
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

		if err := controller.ExecutePlaybook(req.Playbook, req.Parameters); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{
			"status":      "remediation_executed",
			"playbook":    req.Playbook,
			"incident_id": req.IncidentID,
		})
	})

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}

	log.Printf("Starting remediation controller on :%s", port)
	log.Fatal(http.ListenAndServe(":"+port, nil))
}