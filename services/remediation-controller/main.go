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
	"strings"
	"time"

	"github.com/ClickHouse/clickhouse-go/v2"
	"github.com/IBM/sarama"
	neo4j "github.com/neo4j/neo4j-go-driver/v5/neo4j"
	"gopkg.in/yaml.v2"
	appsv1 "k8s.io/api/apps/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"
)

// --- Доменные типы ---

type Playbook struct {
	Name           string               `json:"name" yaml:"name"`
	Description    string               `json:"description" yaml:"description"`
	Type           string               `json:"type" yaml:"type"` // immediate / gradual
	RiskLevel      string               `json:"risk_level" yaml:"risk_level"`
	ManualApproval bool                 `json:"manual_approval" yaml:"manual_approval"`
	Actions        []Action             `json:"actions" yaml:"actions"`
	Parameters     map[string]Parameter `json:"parameters" yaml:"parameters"`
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

type IncidentEvent struct {
	ID          string    `json:"id"`
	PodName     string    `json:"pod_name"`
	Reason      string    `json:"reason"`
	Type        string    `json:"type"`
	Severity    string    `json:"severity"`
	Description string    `json:"description"`
	Timestamp   time.Time `json:"timestamp"`
}

// Сообщение с командой ремедиации из WebUI (Kafka topic remediation-commands)
type RemediationCommand struct {
	CommandID  string                 `json:"command_id"`
	IncidentID string                 `json:"incident_id"`
	Playbook   string                 `json:"playbook"`
	Parameters map[string]interface{} `json:"parameters"`
	CreatedAt  int64                  `json:"created_at"`
	Source     string                 `json:"source"`
}

// --- Контроллер ---

type RemediationController struct {
	neo4jDriver   neo4j.DriverWithContext
	clickhouseDB  clickhouse.Conn
	k8sClient     *kubernetes.Clientset
	dynamicClient dynamic.Interface
	playbooks     map[string]Playbook
	dryRun        bool
}

func (c *RemediationController) currentMode() string {
	mode := getEnv("REMEDIATION_MODE", "semi-auto")
	switch mode {
	case "observe-only", "observe_only", "observe":
		return "observe-only"
	case "suggest":
		return "suggest"
	case "semi-auto", "semiauto":
		return "semi-auto"
	case "full-auto", "fullauto":
		return "full-auto"
	default:
		return "semi-auto"
	}
}

// Разрешена ли авто-ремедиация для данного плейбука в текущем режиме.
func (c *RemediationController) isAllowedForAuto(pb Playbook) bool {
	mode := c.currentMode()

	// High-risk плейбуки с manual_approval никогда не запускаем автоматически.
	if pb.ManualApproval {
		return false
	}

	switch mode {
	case "observe-only", "suggest":
		return false
	case "semi-auto":
		// Разрешаем только low/medium без manual_approval.
		if pb.RiskLevel == "" || pb.RiskLevel == "low" || pb.RiskLevel == "medium" {
			return true
		}
		return false
	case "full-auto":
		// В full-auto пускаем всё, кроме явно помеченных manual_approval.
		return true
	default:
		return false
	}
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

	// Верификация соединений Neo4j и Kubernetes
	// Neo4j rate-limits auth after too many failed attempts (e.g. from pod restarts).
	// We retry with exponential backoff to let the rate limit window expire.
	var neo4jErr error
	for attempt := 1; attempt <= 12; attempt++ {
		verifyCtx, verifyCancel := context.WithTimeout(context.Background(), 10*time.Second)
		neo4jErr = driver.VerifyConnectivity(verifyCtx)
		verifyCancel()

		if neo4jErr == nil {
			log.Printf("Neo4j connectivity verified (attempt %d)", attempt)
			break
		}

		if strings.Contains(neo4jErr.Error(), "AuthenticationRateLimit") {
			// Rate limited — wait longer, the window is typically 30-60s
			waitSec := attempt * 15 // 15s, 30s, 45s, ...
			log.Printf("Neo4j auth rate limited, waiting %ds before retry (attempt %d/12)...", waitSec, attempt)
			time.Sleep(time.Duration(waitSec) * time.Second)
			continue
		}

		// Other errors (network, wrong password, etc.) — shorter retry
		log.Printf("Neo4j connectivity check failed (attempt %d/12): %v", attempt, neo4jErr)
		time.Sleep(5 * time.Second)
	}
	if neo4jErr != nil {
		return nil, fmt.Errorf("neo4j connectivity failed after 12 retries: %v", neo4jErr)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if _, err = k8sClient.CoreV1().Namespaces().List(ctx, metav1.ListOptions{Limit: 1}); err != nil {
		return nil, fmt.Errorf("kubernetes connectivity failed: %v", err)
	}

	// ClickHouse (Audit Log)
	chAddr := getEnv("CLICKHOUSE_ADDR", "clickhouse.platform-clickhouse.svc:9000")
	chUser := getEnv("CLICKHOUSE_USER", "default")
	chPass := getEnv("CLICKHOUSE_PASSWORD", "")
	chDB := getEnv("CLICKHOUSE_DATABASE", "otel")

	chConn, err := clickhouse.Open(&clickhouse.Options{
		Addr: []string{chAddr},
		Auth: clickhouse.Auth{
			Database: chDB,
			Username: chUser,
			Password: chPass,
		},
		DialTimeout: 5 * time.Second,
	})
	if err != nil {
		log.Printf("Warning: failed to connect ClickHouse (%s): %v", chAddr, err)
	} else {
		err = chConn.Exec(context.Background(), `
CREATE TABLE IF NOT EXISTS otel.auditlogs
(
    timestamp   DateTime('UTC'),
    incidentid  String,
    actor       String,
    action      String,
    target      String,
    status      String,
    details     String
)
ENGINE = MergeTree
PARTITION BY toDate(timestamp)
ORDER BY (timestamp, incidentid)
TTL timestamp + INTERVAL 90 DAY
SETTINGS index_granularity = 8192
`)
		if err != nil {
			log.Printf("Warning: failed to create ClickHouse table otel.auditlogs: %v", err)
		} else {
			controller.clickhouseDB = chConn
			log.Printf("ClickHouse audit logging enabled (addr=%s db=%s, table=otel.auditlogs)", chAddr, chDB)
		}
	}

	return controller, nil
}

// --- Playbooks: built-in + external YAML ---

func loadPlaybooks() map[string]Playbook {
	// 1. Дефолтные плейбуки (fallback)
	playbooks := map[string]Playbook{
		"restart-pod": {
			Name:           "restart-pod",
			Description:    "Restart a failing pod",
			Type:           "immediate",
			RiskLevel:      "low",
			ManualApproval: false,
			Actions: []Action{
				{
					Type:        "kubectl",
					Command:     "delete pod {pod_name} -n {namespace}",
					Description: "Delete pod to trigger restart",
				},
			},
			Parameters: map[string]Parameter{
				"namespace": {Type: "string", Required: true, Description: "Namespace of the pod"},
				"pod_name":  {Type: "string", Required: true, Description: "Name of the pod to restart"},
			},
		},
		"scale-up": {
			Name:           "scale-up",
			Description:    "Scale up deployment replicas",
			Type:           "immediate",
			RiskLevel:      "medium",
			ManualApproval: false,
			Actions: []Action{
				{
					Type:        "kubectl",
					Command:     "scale deployment {deployment} --replicas={replicas} -n {namespace}",
					Description: "Scale deployment to specified replicas",
				},
			},
			Parameters: map[string]Parameter{
				"namespace":  {Type: "string", Required: true, Description: "Namespace of the deployment"},
				"deployment": {Type: "string", Required: true, Description: "Name of the deployment"},
				"replicas":   {Type: "integer", Required: true, Default: 3, Description: "Number of replicas"},
			},
		},
		"rollback-deployment": {
			Name:           "rollback-deployment",
			Description:    "Rollback deployment to previous version",
			Type:           "immediate",
			RiskLevel:      "high",
			ManualApproval: true,
			Actions: []Action{
				{
					Type:        "kubectl",
					Command:     "rollout undo deployment/{deployment} -n {namespace}",
					Description: "Rollback to previous deployment version",
				},
			},
			Parameters: map[string]Parameter{
				"namespace":  {Type: "string", Required: true, Description: "Namespace of the deployment"},
				"deployment": {Type: "string", Required: true, Description: "Name of the deployment"},
			},
		},
		"canary-rollout": {
			Name:           "canary-rollout",
			Description:    "Gradual canary rollout with Argo Rollouts",
			Type:           "gradual",
			RiskLevel:      "high",
			ManualApproval: true,
			Actions: []Action{
				{
					Type:        "argo-rollout",
					Command:     "update rollout {rollout} --image {image} -n {namespace}",
					Description: "Update Argo Rollout with new image",
				},
			},
			Parameters: map[string]Parameter{
				"namespace": {Type: "string", Required: true, Description: "Namespace of the rollout"},
				"rollout":   {Type: "string", Required: true, Description: "Name of the Argo Rollout"},
				"image":     {Type: "string", Required: true, Description: "New container image"},
			},
		},
	}

	// 2. Загрузка внешнего YAML (если есть)
	path := getEnv("PLAYBOOKS_PATH", "/etc/aiops/playbooks/response_plans.yaml")
	data, err := os.ReadFile(path)
	if err == nil {
		var config struct {
			Plans []Playbook `yaml:"plans"`
		}
		if err := yaml.Unmarshal(data, &config); err == nil {
			for _, plan := range config.Plans {
				playbooks[plan.Name] = plan
			}
			log.Printf("Loaded %d playbooks from external config %s (merged with defaults)", len(config.Plans), path)
		} else {
			log.Printf("Error parsing playbook YAML: %v. Using defaults only.", err)
		}
	} else {
		log.Printf("External playbooks not found at %s. Using built-in defaults.", path)
	}

	return playbooks
}

// --- Audit helper ---

func (c *RemediationController) audit(ctx context.Context, incidentID, actor, action, target, status, details string) {
	if c.clickhouseDB == nil {
		log.Printf("AUDIT (fallback): [%s] %s %s -> %s (%s)", actor, action, target, status, details)
		return
	}
	go func() {
		err := c.clickhouseDB.AsyncInsert(
			context.Background(),
			`INSERT INTO otel.auditlogs (timestamp, incidentid, actor, action, target, status, details) VALUES (?, ?, ?, ?, ?, ?, ?)`,
			false,
			time.Now().UTC(),
			incidentID,
			actor,
			action,
			target,
			status,
			details,
		)
		if err != nil {
			log.Printf("Failed to write audit log to ClickHouse: %v", err)
		}
	}()
}

// --- Kafka Consumer Loop (incidents) ---

func (c *RemediationController) StartKafkaConsumer(brokers []string) {
	config := sarama.NewConfig()
	config.Consumer.Return.Errors = true

	// Retry connection
	var consumer sarama.Consumer
	var err error
	for i := 0; i < 10; i++ {
		consumer, err = sarama.NewConsumer(brokers, config)
		if err == nil {
			break
		}
		log.Printf("Failed to connect to Kafka (attempt %d/10): %v", i+1, err)
		time.Sleep(5 * time.Second)
	}
	if err != nil {
		log.Printf("WARNING: Could not connect to Kafka after retries: %v (running without Kafka)", err)
	}
	defer consumer.Close()

	// Consume "incidents" topic
	partitionConsumer, err := consumer.ConsumePartition("incidents", 0, sarama.OffsetNewest)
	if err != nil {
		log.Printf("Failed to consume incidents partition: %v (Topic might be missing)", err)
		return
	}
	defer partitionConsumer.Close()

	log.Println("Started consuming incidents from Kafka...")

	for msg := range partitionConsumer.Messages() {
		var incident IncidentEvent
		if err := json.Unmarshal(msg.Value, &incident); err != nil {
			log.Printf("Failed to unmarshal incident event: %v", err)
			continue
		}

		log.Printf("Received Incident from Kafka: %s (%s)", incident.ID, incident.Reason)
		go c.handleIncidentEvent(incident)
	}
}

func (c *RemediationController) handleIncidentEvent(incident IncidentEvent) {
	// Собираем минимальный набор RCA-свойств.
	rcaProps := map[string]interface{}{
		"id":         incident.ID,
		"type":       incident.Type,
		"severity":   incident.Severity,
		"confidence": 0.95,
		"podname":    incident.PodName,
		"affectedservices": []map[string]interface{}{
			{"name": incident.PodName},
		},
	}

	playbookName := c.determinePlaybook(rcaProps)
	if playbookName == "" {
		log.Printf("No playbook found for incident type %s", incident.Type)
		return
	}

	pb, exists := c.playbooks[playbookName]
	if !exists {
		log.Printf("Playbook %s not found in controller map", playbookName)
		return
	}

	// Проверка режима и риска для авто-ремедиации
	if !c.isAllowedForAuto(pb) {
		log.Printf("Auto-remediation skipped for incident %s with playbook %s (mode=%s, risk=%s, manual=%v)",
			incident.ID, playbookName, c.currentMode(), pb.RiskLevel, pb.ManualApproval)

		// Обновляем статус инцидента как pending_approval, чтобы WebUI/ITSM могли подсветить рекомендацию.
		ctx := context.Background()
		_, err := neo4j.ExecuteQuery(
			ctx,
			c.neo4jDriver,
			`
MATCH (rca:RCAFinding {id: $id})
SET rca.status = "pending_approval",
    rca.recommended_playbook = $playbook
RETURN rca
`,
			map[string]any{"id": incident.ID, "playbook": playbookName},
			neo4j.EagerResultTransformer,
			neo4j.ExecuteQueryWithDatabase("neo4j"),
		)
		if err != nil {
			log.Printf("Failed to mark incident %s as pending_approval: %v", incident.ID, err)
		}
		return
	}

	log.Printf("Auto-Remediating Incident %s with Playbook %s (mode=%s, risk=%s)",
		incident.ID, playbookName, c.currentMode(), pb.RiskLevel)

	ctx := context.Background()
	if err := c.ExecuteRemediation(ctx, incident.ID, playbookName, rcaProps); err != nil {
		log.Printf("Failed to remediate incident %s: %v", incident.ID, err)
	} else {
		log.Printf("Successfully triggered remediation for incident %s", incident.ID)
	}
}

// --- Kafka Consumer Loop (remediation-commands) ---

func (c *RemediationController) StartRemediationCommandConsumer(brokers []string) {
	config := sarama.NewConfig()
	config.Consumer.Return.Errors = true

	var consumer sarama.Consumer
	var err error
	for i := 0; i < 10; i++ {
		consumer, err = sarama.NewConsumer(brokers, config)
		if err == nil {
			break
		}
		log.Printf("Failed to connect to Kafka for commands (attempt %d/10): %v", i+1, err)
		time.Sleep(5 * time.Second)
	}
	if err != nil {
		log.Printf("WARNING: Could not connect to Kafka for commands after retries: %v (running without Kafka)", err)
	}
	defer consumer.Close()

	topic := getEnv("KAFKA_REMEDIATION_TOPIC", "remediation-commands")
	pc, err := consumer.ConsumePartition(topic, 0, sarama.OffsetNewest)
	if err != nil {
		log.Printf("Failed to consume remediation-commands from topic %s: %v", topic, err)
		return
	}
	defer pc.Close()

	log.Printf("Started consuming remediation commands from Kafka topic %s...", topic)

	for msg := range pc.Messages() {
		var cmd RemediationCommand
		if err := json.Unmarshal(msg.Value, &cmd); err != nil {
			log.Printf("Failed to unmarshal RemediationCommand: %v", err)
			continue
		}
		go c.handleRemediationCommand(cmd)
	}
}

func (c *RemediationController) handleRemediationCommand(cmd RemediationCommand) {
	ctx := context.Background()
	log.Printf("Received remediation command %s for incident %s (playbook=%s)", cmd.CommandID, cmd.IncidentID, cmd.Playbook)

	// Достаём RCAFinding из Neo4j
	result, err := neo4j.ExecuteQuery(
		ctx,
		c.neo4jDriver,
		`
MATCH (rca:RCAFinding {id: $id})
RETURN rca
LIMIT 1
`,
		map[string]any{"id": cmd.IncidentID},
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase("neo4j"),
	)
	if err != nil {
		log.Printf("failed to fetch RCAFinding %s for remediation command: %v", cmd.IncidentID, err)
		return
	}
	if len(result.Records) == 0 {
		log.Printf("incident %s not found in Neo4j, skipping remediation command %s", cmd.IncidentID, cmd.CommandID)
		return
	}

	rcaNode, _ := result.Records[0].Get("rca")
	rcaProps := rcaNode.(neo4j.Node).Props

	// Переопределяем параметры плейбука параметрами команды
	if len(cmd.Parameters) > 0 {
		rcaProps["manual_parameters"] = cmd.Parameters
	}

	playbookName := cmd.Playbook
	if playbookName == "" {
		playbookName = c.determinePlaybook(rcaProps)
	}
	if playbookName == "" {
		log.Printf("No playbook determined for incident %s in remediation command %s", cmd.IncidentID, cmd.CommandID)
		return
	}

	if _, exists := c.playbooks[playbookName]; !exists {
		log.Printf("Unknown playbook %s in remediation command %s", playbookName, cmd.CommandID)
		return
	}

	log.Printf("Executing remediation command %s for incident %s with playbook %s", cmd.CommandID, cmd.IncidentID, playbookName)

	if err := c.ExecuteRemediation(ctx, cmd.IncidentID, playbookName, rcaProps); err != nil {
		log.Printf("Remediation from command %s failed: %v", cmd.CommandID, err)
	} else {
		log.Printf("Remediation from command %s completed successfully", cmd.CommandID)
	}
}

// --- Основной цикл: выбор инцидентов и ремедиация (polling fallback) ---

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

		pb, exists := c.playbooks[playbookName]
		if !exists {
			log.Printf("Playbook %s not found in controller map", playbookName)
			continue
		}

		// Проверка режима и риска для авто-ремедиации
		if !c.isAllowedForAuto(pb) {
			log.Printf("Auto-remediation skipped in EvaluateAndRemediate for %s with playbook %s (mode=%s, risk=%s, manual=%v)",
				incidentID, playbookName, c.currentMode(), pb.RiskLevel, pb.ManualApproval)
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

	// Strategy 0: веса :REMEDIATED_BY (feedback loop)
	weightedQuery := `
MATCH (r:RCAFinding {type: $type})-[rel:REMEDIATED_BY]->(pb:Playbook)
RETURN pb.name AS playbook,
       sum(coalesce(rel.weight, 0)) AS weight,
       count(*) AS total
ORDER BY weight DESC, total DESC
LIMIT 1
`
	wResult, err := neo4j.ExecuteQuery(
		ctx,
		c.neo4jDriver,
		weightedQuery,
		map[string]any{"type": rcaType},
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase("neo4j"),
	)
	if err == nil && len(wResult.Records) > 0 {
		if pbNameAny, ok := wResult.Records[0].Get("playbook"); ok {
			if pbName, ok2 := pbNameAny.(string); ok2 && pbName != "" {
				if _, exists := c.playbooks[pbName]; exists {
					return pbName
				}
			}
		}
	}

	// Strategy 1: статистика успешных ремедиаций (fallback)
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

	// Strategy 2: статический mapping (default)
	mapping := map[string]string{
		"latency_cascade":              "scale-up",
		"oom_restart_latency":          "restart-pod",
		"oom_restart_cascade":          "restart-pod",
		"network_retransmission":       "rollback-deployment",
		"network_degradation":          "rollback-deployment",
		"ml_anomaly":                   "canary-rollout",
		"critical_process_termination": "restart-pod",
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

	// Audit start
	c.audit(ctx, incidentID, "system", "remediation_start", playbookName, "started",
		fmt.Sprintf("Playbook=%s type=%v", playbookName, rca["type"]))

	// 1. Создаём/обновляем связь REMEDIATED_BY с начальным весом
	_, err := neo4j.ExecuteQuery(
		ctx,
		c.neo4jDriver,
		`
MATCH (rca:RCAFinding {id: $id})
MERGE (pb:Playbook {name: $playbook})
MERGE (rca)-[rel:REMEDIATED_BY]->(pb)
ON CREATE SET rel.weight = 0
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
		log.Printf("Warning: Failed to update incident/link status in Neo4j: %v", err)
	}

	parameters := c.extractParameters(rca, playbook)
	parameters["incident_id"] = incidentID

	for _, action := range playbook.Actions {
		if err := c.ExecuteAction(ctx, action, parameters); err != nil {
			log.Printf("Remediation action failed for incident %s: %v", incidentID, err)

			// 2. Понижаем вес связи REMEDIATED_BY при неуспехе
			_, _ = neo4j.ExecuteQuery(
				ctx,
				c.neo4jDriver,
				`
MATCH (rca:RCAFinding {id: $id})-[rel:REMEDIATED_BY]->(pb:Playbook {name: $playbook})
SET rel.weight = coalesce(rel.weight, 0) - 1,
    rca.status = 'failed',
    rca.remediation_success = false,
    rca.remediation_error = $error
`,
				map[string]any{
					"id":       incidentID,
					"playbook": playbookName,
					"error":    err.Error(),
				},
				neo4j.EagerResultTransformer,
				neo4j.ExecuteQueryWithDatabase("neo4j"),
			)

			// ITSM issue и для неуспешной ремедиации
			go c.createIssue(incidentID, playbookName, rca)

			c.audit(ctx, incidentID, "system", "remediation_failed", playbookName, "failed", err.Error())
			return err
		}
	}

	// 3. Повышаем вес связи REMEDIATED_BY при успешной ремедиации
	_, err = neo4j.ExecuteQuery(
		ctx,
		c.neo4jDriver,
		`
MATCH (rca:RCAFinding {id: $id})-[rel:REMEDIATED_BY]->(pb:Playbook {name: $playbook})
SET rel.weight = coalesce(rel.weight, 0) + 1,
    rca.status = 'resolved',
    rca.remediation_success = true,
    rca.remediation_completed = datetime(),
    rca.remediation_duration =
        duration.between(rca.remediation_started, datetime()).minutes
`,
		map[string]any{
			"id":       incidentID,
			"playbook": playbookName,
		},
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase("neo4j"),
	)

	// Создаём issue в GitVerse/GitFlic
	go c.createIssue(incidentID, playbookName, rca)

	if err == nil {
		c.audit(ctx, incidentID, "system", "remediation_complete", playbookName, "success", "Remediation completed successfully")
	}
	return err
}

func (c *RemediationController) extractParameters(rca map[string]interface{}, playbook Playbook) map[string]interface{} {
	parameters := make(map[string]interface{})

	// Inference из affected_services / pod_name
	if affectedServices, ok := rca["affected_services"].([]interface{}); ok && len(affectedServices) > 0 {
		if service, ok := affectedServices[0].(map[string]interface{}); ok {
			if name, okName := service["name"].(string); okName && name != "" {
				parameters["deployment"] = name
				parameters["rollout"] = name
			}
			parameters["namespace"] = "default"
		}
	}

	if podName, ok := rca["pod_name"].(string); ok && podName != "" {
		parameters["pod_name"] = podName
		parts := strings.Split(podName, "-")
		if len(parts) > 1 {
			parameters["deployment"] = strings.Join(parts[:len(parts)-2], "-")
			parameters["rollout"] = parameters["deployment"]
		}
		parameters["namespace"] = "default"
	}

	// image для canary-rollout по умолчанию
	if _, ok := parameters["image"]; !ok {
		parameters["image"] = "ghcr.io/your-org/demo-api:stable"
	}

	// Дефолты из схемы плейбука
	for paramName, param := range playbook.Parameters {
		if param.Default != nil {
			if _, exists := parameters[paramName]; !exists {
				parameters[paramName] = param.Default
			}
		}
	}

	// Переопределение параметров из команды (manual_parameters)
	if manual, ok := rca["manual_parameters"].(map[string]interface{}); ok {
		for k, v := range manual {
			parameters[k] = v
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

	cmdParsed := cmd
	for k, v := range parameters {
		key := fmt.Sprintf("{%s}", k)
		val := fmt.Sprintf("%v", v)
		cmdParsed = strings.ReplaceAll(cmdParsed, key, val)
	}
	if strings.Contains(cmdParsed, "{") {
		log.Printf("Warning: Command template '%s' has unresolved parameters. Parsed: '%s'", cmd, cmdParsed)
	}

	incidentID, _ := parameters["incident_id"].(string)

	if strings.Contains(cmd, "delete pod") {
		namespace, _ := parameters["namespace"].(string)
		podName, _ := parameters["pod_name"].(string)
		if namespace == "" || podName == "" {
			return fmt.Errorf("missing namespace or pod_name for restart-pod playbook")
		}
		log.Printf("Deleting pod %s/%s to trigger restart", namespace, podName)
		c.audit(ctx, incidentID, "system", "delete_pod", fmt.Sprintf("%s/%s", namespace, podName), "executing", "restart-pod playbook")
		return c.k8sClient.CoreV1().Pods(namespace).Delete(ctx, podName, metav1.DeleteOptions{})
	}

	if strings.Contains(cmd, "scale deployment") {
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
		c.audit(ctx, incidentID, "system", "scale_deployment",
			fmt.Sprintf("%s/%s", namespace, deploymentName), "executing", fmt.Sprintf("replicas=%d", replicas))
		return nil
	}

	if strings.Contains(cmd, "rollout undo") {
		namespace, _ := parameters["namespace"].(string)
		deploymentName, _ := parameters["deployment"].(string)
		if namespace == "" || deploymentName == "" {
			return fmt.Errorf("missing namespace or deployment for rollback-deployment playbook")
		}
		c.audit(ctx, incidentID, "system", "rollback_deployment",
			fmt.Sprintf("%s/%s", namespace, deploymentName), "executing", "")
		return c.rollbackDeployment(ctx, namespace, deploymentName)
	}

	log.Printf("Unknown kubectl command template: %s (noop)", cmd)
	return nil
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
	conf, _ := rca["confidence"].(float64)
	description := fmt.Sprintf(`
Incident ID: %s
Type: %s
Severity: %s
Confidence: %.2f
Playbook: %s
Status: Remediation completed

Root cause: %v
`, incidentID, rca["type"], rca["severity"], conf, playbookName, rca["root_cause_service"])

	var apiURL string
	if platform == "gitflic" {
		apiURL = fmt.Sprintf("%s/api/v1/projects/%s/issues", baseURL, projectID)
	} else {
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
	neo4jURI := getEnv("NEO4J_URI", "bolt://neo4j.platform-neo4j.svc:7687")
	neo4jUser := getEnv("NEO4J_USER", "neo4j")
	neo4jPass := getEnv("NEO4J_PASSWORD", "password")
	kafkaBrokersStr := getEnv("KAFKA_BOOTSTRAP", getEnv("KAFKA_BROKERS", "kafka-kafka-bootstrap.kafka.svc:9092"))
	enableKafka := getEnv("ENABLE_KAFKA", "true") == "true"

	controller, err := NewRemediationController(neo4jURI, neo4jUser, neo4jPass)
	if err != nil {
		log.Fatalf("failed to init remediation controller: %v", err)
	}
	defer controller.neo4jDriver.Close(context.Background())

	brokers := strings.Split(kafkaBrokersStr, ",")

	// Start Kafka Consumers (incidents + remediation-commands)
	if enableKafka {
		go controller.StartKafkaConsumer(brokers)
		go controller.StartRemediationCommandConsumer(brokers)
	}

	// Start Polling Loop (backup mechanism)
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




