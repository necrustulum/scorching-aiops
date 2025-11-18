// services/remediation-controller/main.go
package main

import (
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
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"
)

// --- Доменные типы ---

type Playbook struct {
	Name        string               `json:"name"`
	Description string               `json:"description"`
	Type        string               `json:"type"` // immediate / planned
	Actions     []Action             `json:"actions"`
	Parameters  map[string]Parameter `json:"parameters"`
}

type Action struct {
	Type        string                 `json:"type"`    // "kubectl" и т.п.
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

// Прямой запрос на ремедиацию конкретного инцидента.
type DirectRemediationRequest struct {
	IncidentID string                 `json:"incident_id"`
	Playbook   string                 `json:"playbook,omitempty"`
	Parameters map[string]interface{} `json:"parameters,omitempty"` // пока не используем, на будущее
}

// Статистика по плейбукам для "обучения на фидбэке"
type PlaybookStats struct {
	Playbook string
	Success  int64
	Total    int64
}

// --- Контроллер ---

type RemediationController struct {
	neo4jDriver neo4j.DriverWithContext
	k8sClient   *kubernetes.Clientset
	playbooks   map[string]Playbook
}

// Конструктор: подключаемся к Neo4j и Kubernetes, грузим плейбуки.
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

	controller := &RemediationController{
		neo4jDriver: driver,
		k8sClient:   k8sClient,
		playbooks:   loadPlaybooks(),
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

// Фиксированный набор плейбуков + параметры.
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

// Выбор плейбука с учётом фидбэка из Neo4j.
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
	}
	if pb, ok := mapping[rcaType]; ok {
		return pb
	}
	return ""
}

// Основной workflow одной ремедиации.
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

	return err
}

// Извлекаем параметры для плейбука из RCA + default‑значения.
func (c *RemediationController) extractParameters(rca map[string]interface{}, playbook Playbook) map[string]interface{} {
	parameters := make(map[string]interface{})

	if affectedServices, ok := rca["affected_services"].([]interface{}); ok && len(affectedServices) > 0 {
		if service, ok := affectedServices[0].(map[string]interface{}); ok {
			if name, okName := service["name"].(string); okName && name != "" {
				parameters["deployment"] = name
			}
			parameters["namespace"] = "default"
		}
	}

	if podName, ok := rca["pod_name"].(string); ok && podName != "" {
		parameters["pod_name"] = podName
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

// Выполнение отдельного Action.
func (c *RemediationController) ExecuteAction(
	ctx context.Context,
	action Action,
	parameters map[string]interface{},
) error {
	switch action.Type {
	case "kubectl":
		return c.executeKubernetesAction(ctx, action, parameters)
	default:
		return fmt.Errorf("unsupported action type: %s", action.Type)
	}
}

// Реальная работа с Kubernetes.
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

// Реализация отката деплоймента через предыдущий ReplicaSet.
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

// --- HTTP‑обвязка и main ---

// handleHealth возвращает статус готовности контроллера.
func (c *RemediationController) handleHealth(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]string{
		"status": "ok",
	})
}

// handlePlaybooks отдаёт список доступных плейбуков (для WebUI/дебага).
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

// handleTrigger запускает EvaluateAndRemediate по запросу (ручной триггер).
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

// handleRemediate запускает ремедиацию конкретного инцидента.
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

// main поднимает HTTP‑сервер и периодический цикл ремедиации.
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

// getEnv возвращает значение переменной окружения или defaultValue, если она не установлена.
func getEnv(key, defaultValue string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return defaultValue
}
