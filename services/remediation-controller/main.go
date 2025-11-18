// services/remediation-controller/main.go
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"strconv"
	"time"

	neo4j "github.com/neo4j/neo4j-go-driver/v5/neo4j"
	appsv1 "k8s.io/api/apps/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"
)

// --- Доменные типы ---

type Playbook struct {
	Name        string               `json:"name"`
	Description string               `json:"description"`
	Type        string               `json:"type"` // immediate / gradual
	Actions     []Action             `json:"actions"`
	Parameters  map[string]Parameter `json:"parameters"`
}

type Action struct {
	Type        string                 `json:"type"`    // "kubectl", "argo-rollout"
	Command     string                 `json:"command"` // шаблон команды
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

type DirectRemediationRequest struct {
	IncidentID string                 `json:"incident_id"`
	Playbook   string                 `json:"playbook,omitempty"`
	Parameters map[string]interface{} `json:"parameters,omitempty"`
}

type PlaybookStats struct {
	Playbook string
	Success  int64
	Total    int64
}

// --- Контроллер ---

type RemediationController struct {
	neo4jDriver   neo4j.DriverWithContext
	k8sClient     *kubernetes.Clientset
	dynamicClient dynamic.Interface
	playbooks     map[string]Playbook
	dryRun        bool
}

func NewRemediationController(neo4jURI, neo4jUser, neo4jPassword string) (*RemediationController, error) {
	// Neo4j
	driver, err := neo4j.NewDriverWithContext(neo4jURI, neo4j.BasicAuth(neo4jUser, neo4jPassword, ""))
	if err != nil {
		return nil, fmt.Errorf("failed to create Neo4j driver: %v", err)
	}

	// Kubernetes in‑cluster
	config, err := rest.InClusterConfig()
	if err != nil {
		return nil, fmt.Errorf("failed to get in-cluster Kubernetes config: %v", err)
	}

	k8sClient, err := kubernetes.NewForConfig(config)
	if err != nil {
		return nil, fmt.Errorf("failed to create Kubernetes client: %v", err)
	}

	dynamicClient, err := dynamic.NewForConfig(config)
	if err != nil {
		return nil, fmt.Errorf("failed to create dynamic client: %v", err)
	}

	dryRun := os.Getenv("REMEDIATION_DRY_RUN") == "true"

	controller := &RemediationController{
		neo4jDriver:   driver,
		k8sClient:     k8sClient,
		dynamicClient: dynamicClient,
		playbooks:     loadPlaybooks(),
		dryRun:        dryRun,
	}

	// Верификация соединений
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if err := driver.VerifyConnectivity(ctx); err != nil {
		return nil, fmt.Errorf("neo4j connectivity failed: %v", err)
	}

	if _, err = k8sClient.CoreV1().Namespaces().List(ctx, metav1.ListOptions{Limit: 1}); err != nil {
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
		"canary-rollout": {
			Name:        "canary-rollout",
			Description: "Gradual canary rollout with Argo Rollouts",
			Type:        "gradual",
			Actions: []Action{
				{
					Type:        "argo-rollout",
					Command:     "update rollout {rollout} --image {image} -n {namespace}",
					Description: "Update Argo Rollout with new image",
				},
			},
			Parameters: map[string]Parameter{
				"namespace": {
					Type:        "string",
					Required:    true,
					Description: "Namespace of the rollout",
				},
				"rollout": {
					Type:        "string",
					Required:    true,
					Description: "Name of the Argo Rollout",
				},
				"image": {
					Type:        "string",
					Required:    true,
					Description: "New container image",
				},
			},
		},
	}
}

// --- Основной цикл: выбор инцидентов и ремедиация ---

func (c *RemediationController) EvaluateAndRemediate() {
	ctx := context.Background()

	query := `
MATCH (rca:RCAFinding {status: 'new'})
WHERE rca.confidence >= 0.7
  AND NOT (rca)-[:HAS_REMEDIATION]->()
RETURN rca
ORDER BY rca.confidence DESC
LIMIT 10
`
	result, err := neo4j.ExecuteQuery(
		ctx,
		c.neo4jDriver,
		query,
		nil,
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase("neo4j"),
	)
	if err != nil {
		log.Printf("Error finding incidents for remediation: %v", err)
		return
	}

	for _, record := range result.Records {
		rcaNode, _ := record.Get("rca")
		rca := rcaNode.(neo4j.Node).Props
		incidentID, _ := rca["id"].(string)

		playbookName := c.determinePlaybook(rca)
		if playbookName == "" {
			log.Printf("No playbook found for incident type: %v", rca["type"])
			continue
		}

		if err := c.ExecuteRemediation(ctx, incidentID, playbookName, rca); err != nil {
			log.Printf("Failed to remediate incident %s: %v", incidentID, err)
		} else {
			log.Printf("Successfully triggered remediation for incident %s with playbook %s", incidentID, playbookName)
		}
	}
}

func (c *RemediationController) determinePlaybook(rca map[string]interface{}) string {
	rcaType, _ := rca["type"].(string)
	if rcaType == "" {
		return ""
	}

	ctx := context.Background()

	statsQuery := `
MATCH (r:RCAFinding {type: $type})
WHERE r.remediation_playbook IS NOT NULL
WITH r.remediation_playbook AS playbook,
     count(*) AS total,
     sum(CASE WHEN coalesce(r.remediation_success, false) THEN 1 ELSE 0 END) AS success
RETURN playbook, success, total
ORDER BY (1.0 * success) / total DESC, total DESC
LIMIT 1
`
	statsResult, err := neo4j.ExecuteQuery(
		ctx,
		c.neo4jDriver,
		statsQuery,
		map[string]any{"type": rcaType},
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase("neo4j"),
	)
	if err == nil && len(statsResult.Records) > 0 {
		if pbNameAny, ok := statsResult.Records[0].Get("playbook"); ok {
			if pbName, ok2 := pbNameAny.(string); ok2 && pbName != "" {
				if _, exists := c.playbooks[pbName]; exists {
					return pbName
				}
			}
		}
	}

	mapping := map[string]string{
		"latency_cascade":        "scale-up",
		"oom_restart_latency":    "restart-pod",
		"oom_restart_cascade":    "restart-pod",
		"network_retransmission": "rollback-deployment",
		"network_degradation":    "rollback-deployment",
		"ml_anomaly":             "canary-rollout",
	}
	if pb, ok := mapping[rcaType]; ok {
		return pb
	}
	return ""
}

func (c *RemediationController) ExecuteRemediation(
	ctx context.Context,
	incidentID, playbookName string,
	rca map[string]interface{},
) error {
	playbook, exists := c.playbooks[playbookName]
	if !exists {
		return fmt.Errorf("playbook not found: %s", playbookName)
	}

	_, err := neo4j.ExecuteQuery(
		ctx,
		c.neo4jDriver,
		`
MATCH (rca:RCAFinding {id: $id})
SET rca.status = 'remediating',
    rca.remediation_playbook = $playbook,
    rca.remediation_started = datetime()
`,
		map[string]any{
			"id":       incidentID,
			"playbook": playbookName,
		},
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase("neo4j"),
	)
	if err != nil {
		return fmt.Errorf("failed to update incident status: %v", err)
	}

	parameters := c.extractParameters(rca, playbook)

	for _, action := range playbook.Actions {
		if err := c.ExecuteAction(ctx, action, parameters); err != nil {
			log.Printf("Remediation action failed for incident %s: %v", incidentID, err)

			_, _ = neo4j.ExecuteQuery(
				ctx,
				c.neo4jDriver,
				`
MATCH (rca:RCAFinding {id: $id})
SET rca.status = 'failed',
    rca.remediation_success = false,
    rca.remediation_error = $error
`,
				map[string]any{
					"id":    incidentID,
					"error": err.Error(),
				},
				neo4j.EagerResultTransformer,
				neo4j.ExecuteQueryWithDatabase("neo4j"),
			)
			return err
		}
	}

	_, err = neo4j.ExecuteQuery(
		ctx,
		c.neo4jDriver,
		`
MATCH (rca:RCAFinding {id: $id})
SET rca.status = 'resolved',
    rca.remediation_success = true,
    rca.remediation_completed = datetime(),
    rca.remediation_duration =
        duration.between(rca.remediation_started, datetime()).minutes
`,
		map[string]any{
			"id": incidentID,
		},
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase("neo4j"),
	)

	// Создаём issue в GitVerse/GitFlic
	go c.createIssue(incidentID, playbookName, rca)

	return err
}

func (c *RemediationController) extractParameters(rca map[string]interface{}, playbook Playbook) map[string]interface{} {
	parameters := make(map[string]interface{})

	if affectedServices, ok := rca["affected_services"].([]interface{}); ok && len(affectedServices) > 0 {
		if service, ok := affectedServices[0].(map[string]interface{}); ok {
			if name, okName := service["name"].(string); okName && name != "" {
				parameters["deployment"] = name
				parameters["rollout"] = name // для Argo Rollouts
			}
			parameters["namespace"] = "default"
		}
	}

	if podName, ok := rca["pod_name"].(string); ok && podName != "" {
		parameters["pod_name"] = podName
	}

	// Для canary-rollout берём image из рекомендаций (или дефолтный)
	if _, ok := parameters["image"]; !ok {
		parameters["image"] = "ghcr.io/your-org/demo-api:stable"
	}

	for paramName, param := range playbook.Parameters {
		if param.Default != nil {
			if _, exists := parameters[paramName]; !exists {
				parameters[paramName] = param.Default
			}
		}
	}

	return parameters
}

func (c *RemediationController) ExecuteAction(
	ctx context.Context,
	action Action,
	parameters map[string]interface{},
) error {
	if c.dryRun {
		log.Printf("[DRY-RUN] Would execute %s: %s", action.Type, action.Command)
		return nil
	}

	switch action.Type {
	case "kubectl":
		return c.executeKubernetesAction(ctx, action, parameters)
	case "argo-rollout":
		return c.executeArgoRollout(ctx, parameters)
	default:
		return fmt.Errorf("unsupported action type: %s", action.Type)
	}
}

func (c *RemediationController) executeKubernetesAction(
	ctx context.Context,
	action Action,
	parameters map[string]interface{},
) error {
	cmd := action.Command

	switch cmd {
	case "delete pod {pod_name} -n {namespace}":
		namespace, _ := parameters["namespace"].(string)
		podName, _ := parameters["pod_name"].(string)
		if namespace == "" || podName == "" {
			return fmt.Errorf("missing namespace or pod_name for restart-pod playbook")
		}
		log.Printf("Deleting pod %s/%s to trigger restart", namespace, podName)
		return c.k8sClient.CoreV1().Pods(namespace).Delete(ctx, podName, metav1.DeleteOptions{})

	case "scale deployment {deployment} --replicas={replicas} -n {namespace}":
		namespace, _ := parameters["namespace"].(string)
		deploymentName, _ := parameters["deployment"].(string)
		if namespace == "" || deploymentName == "" {
			return fmt.Errorf("missing namespace or deployment for scale-up playbook")
		}

		replicasAny, ok := parameters["replicas"]
		if !ok {
			replicasAny = 3
		}
		var replicas int32 = 1
		switch v := replicasAny.(type) {
		case int:
			replicas = int32(v)
		case int32:
			replicas = v
		case int64:
			replicas = int32(v)
		case float64:
			replicas = int32(v)
		default:
			replicas = 3
		}

		deploy, err := c.k8sClient.AppsV1().Deployments(namespace).Get(ctx, deploymentName, metav1.GetOptions{})
		if err != nil {
			return fmt.Errorf("failed to get deployment %s/%s: %v", namespace, deploymentName, err)
		}

		deploy.Spec.Replicas = &replicas
		if _, err := c.k8sClient.AppsV1().Deployments(namespace).Update(ctx, deploy, metav1.UpdateOptions{}); err != nil {
			return fmt.Errorf("failed to scale deployment %s/%s: %v", namespace, deploymentName, err)
		}
		log.Printf("Scaled deployment %s/%s to %d replicas", namespace, deploymentName, replicas)
		return nil

	case "rollout undo deployment/{deployment} -n {namespace}":
		namespace, _ := parameters["namespace"].(string)
		deploymentName, _ := parameters["deployment"].(string)
		if namespace == "" || deploymentName == "" {
			return fmt.Errorf("missing namespace or deployment for rollback-deployment playbook")
		}

		return c.rollbackDeployment(ctx, namespace, deploymentName)

	default:
		log.Printf("Unknown kubectl command template: %s (noop)", cmd)
		return nil
	}
}

func (c *RemediationController) rollbackDeployment(
	ctx context.Context,
	namespace, deploymentName string,
) error {
	deploy, err := c.k8sClient.AppsV1().Deployments(namespace).Get(ctx, deploymentName, metav1.GetOptions{})
	if err != nil {
		return fmt.Errorf("failed to get deployment %s/%s: %v", namespace, deploymentName, err)
	}

	currentRevStr := deploy.Annotations["deployment.kubernetes.io/revision"]
	currentRev, err := strconv.ParseInt(currentRevStr, 10, 64)
	if err != nil {
		log.Printf("deployment %s/%s has no valid revision annotation, skipping rollback", namespace, deploymentName)
		return nil
	}

	rsList, err := c.k8sClient.AppsV1().ReplicaSets(namespace).List(ctx, metav1.ListOptions{})
	if err != nil {
		return fmt.Errorf("failed to list replicasets: %v", err)
	}

	var previousRS *appsv1.ReplicaSet
	var previousRev int64 = -1

	for i := range rsList.Items {
		rs := &rsList.Items[i]

		owned := false
		for _, owner := range rs.OwnerReferences {
			if owner.Kind == "Deployment" && owner.Name == deploymentName {
				owned = true
				break
			}
		}
		if !owned {
			continue
		}

		revStr := rs.Annotations["deployment.kubernetes.io/revision"]
		rev, err := strconv.ParseInt(revStr, 10, 64)
		if err != nil {
			continue
		}

		if rev < currentRev && rev > previousRev {
			previousRev = rev
			previousRS = rs
		}
	}

	if previousRS == nil {
		log.Printf("No previous ReplicaSet found for deployment %s/%s, nothing to rollback", namespace, deploymentName)
		return nil
	}

	deploy.Spec.Template = previousRS.Spec.Template
	if _, err := c.k8sClient.AppsV1().Deployments(namespace).Update(ctx, deploy, metav1.UpdateOptions{}); err != nil {
		return fmt.Errorf("failed to update deployment %s/%s to previous template: %v", namespace, deploymentName, err)
	}

	log.Printf("Rolled back deployment %s/%s from revision %d to %d", namespace, deploymentName, currentRev, previousRev)
	return nil
}

// --- Argo Rollouts ---

func (c *RemediationController) executeArgoRollout(ctx context.Context, parameters map[string]interface{}) error {
	namespace, _ := parameters["namespace"].(string)
	rolloutName, _ := parameters["rollout"].(string)
	image, _ := parameters["image"].(string)

	if namespace == "" || rolloutName == "" || image == "" {
		return fmt.Errorf("missing namespace, rollout, or image for canary-rollout")
	}

	gvr := schema.GroupVersionResource{
		Group:    "argoproj.io",
		Version:  "v1alpha1",
		Resource: "rollouts",
	}

	rollout, err := c.dynamicClient.Resource(gvr).Namespace(namespace).Get(ctx, rolloutName, metav1.GetOptions{})
	if err != nil {
		return fmt.Errorf("failed to get rollout %s/%s: %w", namespace, rolloutName, err)
	}

	// Обновляем image в spec.template.spec.containers[0]
	spec, ok := rollout.Object["spec"].(map[string]interface{})
	if !ok {
		return fmt.Errorf("rollout spec not found")
	}
	template, ok := spec["template"].(map[string]interface{})
	if !ok {
		return fmt.Errorf("rollout template not found")
	}
	podSpec, ok := template["spec"].(map[string]interface{})
	if !ok {
		return fmt.Errorf("rollout pod spec not found")
	}
	containers, ok := podSpec["containers"].([]interface{})
	if !ok || len(containers) == 0 {
		return fmt.Errorf("rollout containers not found")
	}
	container := containers[0].(map[string]interface{})
	container["image"] = image

	_, err = c.dynamicClient.Resource(gvr).Namespace(namespace).Update(ctx, rollout, metav1.UpdateOptions{})
	if err != nil {
		return fmt.Errorf("failed to update rollout %s/%s: %w", namespace, rolloutName, err)
	}

	log.Printf("Updated Argo Rollout %s/%s with image %s", namespace, rolloutName, image)
	return nil
}

// --- ITSM Integration (GitVerse/GitFlic) ---

func (c *RemediationController) createIssue(incidentID, playbookName string, rca map[string]interface{}) {
	platform := os.Getenv("ITSM_PLATFORM") // "gitverse" или "gitflic"
	baseURL := os.Getenv("ITSM_URL")
	token := os.Getenv("ITSM_TOKEN")
	projectID := os.Getenv("ITSM_PROJECT_ID")

	if baseURL == "" || token == "" || projectID == "" {
		log.Printf("ITSM not configured, skipping issue creation")
		return
	}

	title := fmt.Sprintf("AIOps: %s resolved with %s", rca["type"], playbookName)
	description := fmt.Sprintf(`
Incident ID: %s
Type: %s
Severity: %s
Confidence: %.2f
Playbook: %s
Status: Remediation completed

Root cause: %s
`, incidentID, rca["type"], rca["severity"], rca["confidence"], playbookName, rca["root_cause_service"])

	var apiURL string
	if platform == "gitflic" {
		// GitFlic API (похож на GitLab)
		apiURL = fmt.Sprintf("%s/api/v1/projects/%s/issues", baseURL, projectID)
	} else {
		// GitVerse API (аналог GitLab)
		apiURL = fmt.Sprintf("%s/api/v4/projects/%s/issues", baseURL, projectID)
	}

	payload := map[string]interface{}{
		"title":       title,
		"description": description,
		"labels":      fmt.Sprintf("aiops,incident,%s", incidentID),
	}

	body, _ := json.Marshal(payload)
	req, err := http.NewRequest("POST", apiURL, bytes.NewBuffer(body))
	if err != nil {
		log.Printf("Failed to create ITSM request: %v", err)
		return
	}

	req.Header.Set("Content-Type", "application/json")
	if platform == "gitflic" {
		req.Header.Set("Authorization", "Bearer "+token)
	} else {
		req.Header.Set("PRIVATE-TOKEN", token)
	}

	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		log.Printf("Failed to send ITSM request: %v", err)
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusCreated && resp.StatusCode != http.StatusOK {
		log.Printf("Failed to create ITSM issue: status %d", resp.StatusCode)
		return
	}

	log.Printf("Created ITSM issue for incident %s on %s", incidentID, platform)
}

// --- HTTP‑обвязка ---

func (c *RemediationController) handleHealth(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]string{
		"status": "ok",
	})
}

func (c *RemediationController) handlePlaybooks(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	out := make([]Playbook, 0, len(c.playbooks))
	for _, pb := range c.playbooks {
		out = append(out, pb)
	}
	if err := json.NewEncoder(w).Encode(out); err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte(`{"error":"failed to encode playbooks"}`))
	}
}

func (c *RemediationController) handleTrigger(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}

	go c.EvaluateAndRemediate()

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]string{
		"status": "triggered",
	})
}

func (c *RemediationController) handleRemediate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}

	var req DirectRemediationRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"error":"invalid JSON"}`))
		return
	}
	if req.IncidentID == "" {
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"error":"incident_id is required"}`))
		return
	}

	ctx := r.Context()

	result, err := neo4j.ExecuteQuery(
		ctx,
		c.neo4jDriver,
		`
MATCH (rca:RCAFinding {id: $id})
RETURN rca
LIMIT 1
`,
		map[string]any{"id": req.IncidentID},
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase("neo4j"),
	)
	if err != nil {
		log.Printf("failed to fetch RCAFinding %s: %v", req.IncidentID, err)
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte(`{"error":"failed to fetch RCAFinding"}`))
		return
	}
	if len(result.Records) == 0 {
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write([]byte(`{"error":"incident not found"}`))
		return
	}

	rcaNode, _ := result.Records[0].Get("rca")
	rcaProps := rcaNode.(neo4j.Node).Props

	playbookName := req.Playbook
	if playbookName == "" {
		playbookName = c.determinePlaybook(rcaProps)
	}
	if playbookName == "" {
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"error":"could not determine playbook for this incident"}`))
		return
	}

	if _, exists := c.playbooks[playbookName]; !exists {
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"error":"unknown playbook"}`))
		return
	}

	log.Printf("Direct remediation requested for incident %s with playbook %s", req.IncidentID, playbookName)

	if err := c.ExecuteRemediation(ctx, req.IncidentID, playbookName, rcaProps); err != nil {
		log.Printf("Direct remediation failed for %s: %v", req.IncidentID, err)
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte(fmt.Sprintf(`{"error":"%s"}`, err.Error())))
		return
	}

	w.Header().Set("Content-Type", "application/json")
	resp := map[string]any{
		"status":      "remediation_started",
		"incident_id": req.IncidentID,
		"playbook":    playbookName,
	}
	_ = json.NewEncoder(w).Encode(resp)
}

// --- main ---

func main() {
	neo4jURI := getEnv("NEO4J_URI", "bolt://neo4j.aiops-graph:7687")
	neo4jUser := getEnv("NEO4J_USER", "neo4j")
	neo4jPass := getEnv("NEO4J_PASSWORD", "password")

	controller, err := NewRemediationController(neo4jURI, neo4jUser, neo4jPass)
	if err != nil {
		log.Fatalf("failed to init remediation controller: %v", err)
	}
	defer controller.neo4jDriver.Close(context.Background())

	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()

		for range ticker.C {
			controller.EvaluateAndRemediate()
		}
	}()

	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", controller.handleHealth)
	mux.HandleFunc("/api/playbooks", controller.handlePlaybooks)
	mux.HandleFunc("/api/remediation/trigger", controller.handleTrigger)
	mux.HandleFunc("/api/remediate", controller.handleRemediate)

	addr := getEnv("HTTP_LISTEN_ADDR", ":8080")
	log.Printf("Remediation controller listening on %s", addr)
	if err := http.ListenAndServe(addr, mux); err != nil {
		log.Fatalf("http server failed: %v", err)
	}
}

func getEnv(key, defaultValue string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return defaultValue
}
