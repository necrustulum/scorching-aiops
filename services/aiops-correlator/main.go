// services/aiops-correlator/main.go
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
	"sync"
	"time"

	"github.com/IBM/sarama"
	neo4j "github.com/neo4j/neo4j-go-driver/v5/neo4j"
	"gopkg.in/yaml.v3"
)

// =====================================================
// Domain types
// =====================================================

type CorrelationService struct {
	driver     neo4j.DriverWithContext
	producer   sarama.SyncProducer
	heuristics HeuristicsConfig
	mu         sync.RWMutex // защита для адаптации эвристик
}

type Incident struct {
	ID          string    `json:"id"`
	Type        string    `json:"type"`
	Confidence  float64   `json:"confidence"`
	Timestamp   time.Time `json:"timestamp"`
	Description string    `json:"description"`
	Severity    string    `json:"severity"`
	Status      string    `json:"status"`
	// Поля для Remediation Controller
	PodName string `json:"pod_name,omitempty"`
	Reason  string `json:"reason,omitempty"`
}

type Correlation struct {
	ID         string    `json:"id"`
	EBPFEvent  string    `json:"ebpf_event"`
	OTelSpan   string    `json:"otel_span"`
	Confidence float64   `json:"confidence"`
	Timestamp  time.Time `json:"timestamp"`
}

// Обратная связь от SRE / пользователя
type FeedbackRequest struct {
	IncidentID      string `json:"incident_id"`
	IsFalsePositive bool   `json:"is_false_positive"`
	Comment         string `json:"comment,omitempty"`
}

// =====================================================
// Heuristics config (из YAML)
// =====================================================

type HeuristicsConfig struct {
	Heuristics map[string]map[string]interface{} `yaml:"heuristics"`
}

func loadHeuristics(path string) HeuristicsConfig {
	data, err := os.ReadFile(path)
	if err != nil {
		log.Printf("Warning: failed to load heuristics from %s: %v", path, err)
		return HeuristicsConfig{Heuristics: make(map[string]map[string]interface{})}
	}
	var cfg HeuristicsConfig
	if err := yaml.Unmarshal(data, &cfg); err != nil {
		log.Printf("Warning: failed to parse heuristics YAML: %v", err)
		return HeuristicsConfig{Heuristics: make(map[string]map[string]interface{})}
	}
	return cfg
}

func (cfg *HeuristicsConfig) Threshold(heuristic, key string, fallback float64) float64 {
	if h, ok := cfg.Heuristics[heuristic]; ok {
		if val, ok := h[key]; ok {
			switch v := val.(type) {
			case float64:
				return v
			case int:
				return float64(v)
			}
		}
	}
	return fallback
}

func (cfg *HeuristicsConfig) ThresholdInt(heuristic, key string, fallback int) int {
	if h, ok := cfg.Heuristics[heuristic]; ok {
		if val, ok := h[key]; ok {
			switch v := val.(type) {
			case int:
				return v
			case float64:
				return int(v)
			}
		}
	}
	return fallback
}

func (cfg *HeuristicsConfig) StrValue(heuristic, key, fallback string) string {
	if h, ok := cfg.Heuristics[heuristic]; ok {
		if val, ok := h[key]; ok {
			if s, ok := val.(string); ok {
				return s
			}
		}
	}
	return fallback
}

// =====================================================
// Конструктор
// =====================================================

func NewCorrelationService(uri, username, password, heuristicsPath string, kafkaBrokers []string) (*CorrelationService, error) {
	// 1. Neo4j Connection
	driver, err := neo4j.NewDriverWithContext(uri, neo4j.BasicAuth(username, password, ""))
	if err != nil {
		return nil, err
	}

	// 2. Load Heuristics
	heuristics := loadHeuristics(heuristicsPath)

	// 3. Kafka Producer (Critical for Remediation!)
	config := sarama.NewConfig()
	config.Producer.Return.Successes = true
	config.Producer.RequiredAcks = sarama.WaitForAll

	var producer sarama.SyncProducer
	if len(kafkaBrokers) > 0 && kafkaBrokers[0] != "" {
		producer, err = sarama.NewSyncProducer(kafkaBrokers, config)
		if err != nil {
			log.Printf("Warning: Failed to start Kafka producer: %v. Remediation will not work.", err)
		} else {
			log.Println("Kafka Producer initialized successfully.")
		}
	}

	return &CorrelationService{
		driver:     driver,
		producer:   producer,
		heuristics: heuristics,
	}, nil
}

func (s *CorrelationService) Close() {
	_ = s.driver.Close(context.Background())
	if s.producer != nil {
		_ = s.producer.Close()
	}
}

// Helper to publish incidents to Kafka
func (s *CorrelationService) publishIncidentToKafka(incident Incident) {
	if s.producer == nil {
		return
	}

	// Map internal Incident to the format expected by Remediation Controller
	// Remediation Controller expects: { "id": "...", "pod_name": "...", "reason": "..." }
	payload, _ := json.Marshal(incident)

	msg := &sarama.ProducerMessage{
		Topic: "incidents",
		Value: sarama.ByteEncoder(payload),
	}

	_, _, err := s.producer.SendMessage(msg)
	if err != nil {
		log.Printf("Failed to publish incident to Kafka: %v", err)
	} else {
		log.Printf("-> Sent Incident %s to Kafka (Reason: %s)", incident.ID, incident.Reason)
	}
}

// =====================================================
// Ingestion: eBPF event
// =====================================================

func (s *CorrelationService) IngestEBPFEvent(event map[string]interface{}) error {
	ctx := context.Background()

	ts := time.Now().UTC().Format(time.RFC3339Nano)
	eventType := firstString(event["event_type"])
	if eventType == "" {
		eventType = "unknown"
	}

	var podName string
	if k8s, ok := event["k8s"].(map[string]interface{}); ok {
		if pod, ok := k8s["pod"].(map[string]interface{}); ok {
			podName = firstString(pod["name"])
		}
	}
	if podName == "" {
		podName = "unknown"
	}

	var processExec string
	if proc, ok := event["process"].(map[string]interface{}); ok {
		processExec = firstString(proc["executable"])
	}

	eventID := firstString(event["id"])
	if eventID == "" {
		eventID = fmt.Sprintf("ebpf-%d-%s", time.Now().UnixNano(), podName)
	}
	event["id"] = eventID
	event["timestamp"] = ts

	payloadJSON, _ := json.Marshal(event)

	_, err := neo4j.ExecuteQuery(
		ctx,
		s.driver,
		`
MERGE (p:Pod {name: $pod_name})
MERGE (e:EBPFEvent {id: $event_id})
SET e.timestamp = datetime($timestamp),
    e.event_type = $event_type,
    e.pod_name = $pod_name,
    e.process_executable = $process_exec,
    e.raw = $payload
MERGE (p)-[:GENERATED]->(e)
`,
		map[string]any{
			"event_id":     eventID,
			"timestamp":    ts,
			"event_type":   eventType,
			"pod_name":     podName,
			"process_exec": processExec,
			"payload":      string(payloadJSON),
		},
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase("neo4j"),
	)
	return err
}

// =====================================================
// Ingestion: OTel span
// =====================================================

func (s *CorrelationService) IngestOTelSpan(span map[string]interface{}) error {
	ctx := context.Background()
	ts := time.Now().UTC().Format(time.RFC3339Nano)

	attrs := extractAttributes(span)

	spanID := firstString(
		span["span_id"],
		span["spanId"],
		attrs["span.id"],
	)
	if spanID == "" {
		spanID = fmt.Sprintf("span-%d", time.Now().UnixNano())
	}
	traceID := firstString(
		span["trace_id"],
		span["traceId"],
		attrs["trace.id"],
	)
	if traceID == "" {
		traceID = "unknown"
	}

	serviceName := firstString(
		attrs["service.name"],
		span["service_name"],
	)
	if serviceName == "" {
		serviceName = "unknown-service"
	}

	podName := firstString(attrs["k8s.pod.name"])
	processExec := firstString(attrs["process.executable"])

	span["span_id"] = spanID
	span["trace_id"] = traceID
	span["timestamp"] = ts

	payloadJSON, _ := json.Marshal(span)

	_, err := neo4j.ExecuteQuery(
		ctx,
		s.driver,
		`
MERGE (s:Service {name: $service_name})
MERGE (span:OTelSpan {span_id: $span_id, trace_id: $trace_id})
SET span.timestamp = datetime($timestamp),
    span.service_name = $service_name,
    span.pod_name = $pod_name,
    span.process_executable = $process_exec,
    span.raw = $payload
MERGE (s)-[:HAS_SPAN]->(span)
WITH s, span
CALL {
  WITH span
  WHERE $pod_name <> ''
  MERGE (p:Pod {name: $pod_name})
  MERGE (s)-[:HAS_POD]->(p)
  MERGE (p)-[:HAS_SPAN]->(span)
}
`,
		map[string]any{
			"span_id":      spanID,
			"trace_id":     traceID,
			"timestamp":    ts,
			"service_name": serviceName,
			"pod_name":     podName,
			"process_exec": processExec,
			"payload":      string(payloadJSON),
		},
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase("neo4j"),
	)
	return err
}

// =====================================================
// Background: Correlation (eBPF <-> OTel)
// =====================================================

func (s *CorrelationService) RunCorrelation() {
	ctx := context.Background()
	ts := time.Now().UTC().Format(time.RFC3339Nano)

	query := `
MATCH (e:EBPFEvent), (span:OTelSpan)
WHERE e.timestamp >= datetime() - duration('PT5M')
  AND span.timestamp >= datetime() - duration('PT5M')
  AND e.pod_name = span.pod_name
  AND e.process_executable = span.process_executable
  AND NOT (e)-[:CORRELATES_WITH]-(span)
WITH e, span
LIMIT 100
MERGE (e)-[r:CORRELATES_WITH]->(span)
SET r.confidence = 0.9,
    r.timestamp = datetime($now)
RETURN count(r) AS cnt
`
	result, err := neo4j.ExecuteQuery(
		ctx,
		s.driver,
		query,
		map[string]any{"now": ts},
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase("neo4j"),
	)
	if err != nil {
		log.Printf("Correlation error: %v", err)
		return
	}
	if len(result.Records) > 0 {
		cnt, _ := result.Records[0].Get("cnt")
		if c, ok := cnt.(int64); ok && c > 0 {
			log.Printf("Created %d new correlations", c)
		}
	}
}

// =====================================================
// Background: RCA Heuristics
// =====================================================

func (s *CorrelationService) RunRCAHeuristics() {
	ctx := context.Background()

	s.checkLatencyCascade(ctx)
	s.checkOOMRestartLatency(ctx)
	s.checkNetworkDegradation(ctx)
}

func (s *CorrelationService) checkLatencyCascade(ctx context.Context) {
	dbThreshold := s.heuristics.Threshold("latency_cascade", "db_p99_latency", 1000.0)
	apiThreshold := s.heuristics.Threshold("latency_cascade", "api_p99_latency", 2000.0)
	feErrorThreshold := s.heuristics.Threshold("latency_cascade", "frontend_error_rate", 0.05)
	severity := s.heuristics.StrValue("latency_cascade", "severity", "critical")
	confidence := s.heuristics.Threshold("latency_cascade", "confidence", 0.85)

	query := fmt.Sprintf(`
MATCH (db:Service {name: 'postgresql'})
MATCH (api:Service)-[:DEPENDS_ON]->(db)
MATCH (frontend:Service)-[:DEPENDS_ON]->(api)
WHERE db.p99_latency > %f
  AND api.p99_latency > %f
  AND frontend.error_rate > %f
WITH db, api, frontend
WHERE NOT EXISTS {
  MATCH (rca:RCAFinding {type: 'latency_cascade'})
  WHERE rca.root_cause_service = db.name
    AND datetime() - rca.timestamp < duration('PT5M')
}
CREATE (rca:RCAFinding {
  id: 'latency_cascade_' + toString(timestamp()),
  type: 'latency_cascade',
  description: 'DB latency cascade через API к frontend',
  severity: '%s',
  confidence: %f,
  timestamp: datetime(),
  status: 'new',
  root_cause_service: db.name,
  affected_services: [api.name, frontend.name]
})
MERGE (rca)-[:ROOT_CAUSE]->(db)
MERGE (rca)-[:AFFECTS]->(api)
MERGE (rca)-[:AFFECTS]->(frontend)
RETURN rca.id AS id, db.name AS db_name
`, dbThreshold, apiThreshold, feErrorThreshold, severity, confidence)

	result, err := neo4j.ExecuteQuery(
		ctx,
		s.driver,
		query,
		nil,
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase("neo4j"),
	)
	if err != nil {
		log.Printf("checkLatencyCascade error: %v", err)
		return
	}
	for _, rec := range result.Records {
		if id, ok := rec.Get("id"); ok {
			dbName, _ := rec.Get("db_name")
			log.Printf("🚨 DETECTED: RCAFinding (latency_cascade): %v", id)

			// TRIGGER REMEDIATION
			s.publishIncidentToKafka(Incident{
				ID:          toString(id),
				Type:        "latency_cascade",
				Reason:      "High Latency",   // Matches Playbook Trigger
				PodName:     toString(dbName), // Assuming service maps to pod for demo
				Severity:    severity,
				Description: "DB latency cascade",
				Timestamp:   time.Now(),
			})
		}
	}
}

func (s *CorrelationService) checkOOMRestartLatency(ctx context.Context) {
	restartThreshold := s.heuristics.ThresholdInt("oom_restart_latency", "restart_count", 3)
	latencyIncrease := s.heuristics.Threshold("oom_restart_latency", "latency_increase", 0.3)
	severity := s.heuristics.StrValue("oom_restart_latency", "severity", "high")
	confidence := s.heuristics.Threshold("oom_restart_latency", "confidence", 0.80)

	query := fmt.Sprintf(`
MATCH (p:Pod)-[:BELONGS_TO]->(svc:Service)
WHERE p.restart_count >= %d
  AND svc.p99_latency > svc.baseline_latency * (1.0 + %f)
WITH svc, p
WHERE NOT EXISTS {
  MATCH (rca:RCAFinding {type: 'oom_restart_latency'})
  WHERE rca.root_cause_service = svc.name
    AND datetime() - rca.timestamp < duration('PT5M')
}
CREATE (rca:RCAFinding {
  id: 'oom_restart_latency_' + toString(timestamp()),
  type: 'oom_restart_latency',
  description: 'OOM restart → latency в ' + svc.name,
  severity: '%s',
  confidence: %f,
  timestamp: datetime(),
  status: 'new',
  root_cause_service: svc.name,
  affected_services: [svc.name]
})
MERGE (rca)-[:ROOT_CAUSE]->(svc)
RETURN rca.id AS id, p.name AS pod_name
`, restartThreshold, latencyIncrease, severity, confidence)

	result, err := neo4j.ExecuteQuery(
		ctx,
		s.driver,
		query,
		nil,
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase("neo4j"),
	)
	if err != nil {
		log.Printf("checkOOMRestartLatency error: %v", err)
		return
	}
	for _, rec := range result.Records {
		if id, ok := rec.Get("id"); ok {
			podName, _ := rec.Get("pod_name")
			log.Printf("🚨 DETECTED: RCAFinding (oom_restart_latency): %v", id)

			// TRIGGER REMEDIATION
			s.publishIncidentToKafka(Incident{
				ID:          toString(id),
				Type:        "oom_restart_latency",
				Reason:      "Critical Process Termination", // Matches Playbook Trigger
				PodName:     toString(podName),
				Severity:    severity,
				Description: "Service restart loop detected",
				Timestamp:   time.Now(),
			})
		}
	}
}

func (s *CorrelationService) checkNetworkDegradation(ctx context.Context) {
	retransmitThreshold := s.heuristics.Threshold("network_degradation", "retransmit_rate", 0.05)
	latencyThreshold := s.heuristics.Threshold("network_degradation", "latency_p99", 500.0)
	severity := s.heuristics.StrValue("network_degradation", "severity", "high")
	confidence := s.heuristics.Threshold("network_degradation", "confidence", 0.75)

	query := fmt.Sprintf(`
MATCH (svc:Service)
WHERE svc.tcp_retransmit_rate > %f
  AND svc.p99_latency > %f
WITH svc
WHERE NOT EXISTS {
  MATCH (rca:RCAFinding {type: 'network_degradation'})
  WHERE rca.root_cause_service = svc.name
    AND datetime() - rca.timestamp < duration('PT5M')
}
CREATE (rca:RCAFinding {
  id: 'network_degradation_' + toString(timestamp()),
  type: 'network_degradation',
  description: 'Network degradation (retransmit + latency) в ' + svc.name,
  severity: '%s',
  confidence: %f,
  timestamp: datetime(),
  status: 'new',
  root_cause_service: svc.name,
  affected_services: [svc.name]
})
MERGE (rca)-[:ROOT_CAUSE]->(svc)
RETURN rca.id AS id, svc.name as svc_name
`, retransmitThreshold, latencyThreshold, severity, confidence)

	result, err := neo4j.ExecuteQuery(
		ctx,
		s.driver,
		query,
		nil,
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase("neo4j"),
	)
	if err != nil {
		log.Printf("checkNetworkDegradation error: %v", err)
		return
	}
	for _, rec := range result.Records {
		if id, ok := rec.Get("id"); ok {
			svcName, _ := rec.Get("svc_name")
			log.Printf("🚨 DETECTED: RCAFinding (network_degradation): %v", id)

			// TRIGGER REMEDIATION
			s.publishIncidentToKafka(Incident{
				ID:          toString(id),
				Type:        "network_degradation",
				Reason:      "Network Packet Loss", // Matches Playbook Trigger
				PodName:     toString(svcName),
				Severity:    severity,
				Description: "High network retransmission",
				Timestamp:   time.Now(),
			})
		}
	}
}

// =====================================================
// Background: ML Anomaly Detection
// =====================================================

func (s *CorrelationService) DetectMLAnomalies() {
	ctx := context.Background()
	mlURL := getEnv("ML_DETECTOR_URL", "http://ml-anomaly-detector.platform-ml.svc:8000")

	result, err := neo4j.ExecuteQuery(ctx, s.driver,
		`MATCH (svc:Service)
		 WHERE svc.p99_latency IS NOT NULL
		 RETURN svc.name AS name, 
		        svc.p99_latency AS latency,
		        coalesce(svc.error_rate, 0.0) AS error_rate,
		        coalesce(svc.cpu_usage, 0.3) AS cpu,
		        coalesce(svc.memory_usage, 0.4) AS memory`,
		nil,
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase("neo4j"),
	)
	if err != nil {
		log.Printf("Failed to fetch service metrics: %v", err)
		return
	}

	// =====================================================
	// Feedback Loop: обучение на False Positive
	// =====================================================

	// HTTP‑обработчик для приёма обратной связи
	func (s *CorrelationService) HandleFeedback(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}

		var req FeedbackRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, "invalid JSON", http.StatusBadRequest)
			return
		}
		if req.IncidentID == "" {
			http.Error(w, "incident_id is required", http.StatusBadRequest)
			return
		}

		ctx := r.Context()

		// Сохраняем Feedback в граф и вытаскиваем тип инцидента
		result, err := neo4j.ExecuteQuery(
			ctx,
			s.driver,
			`
	MATCH (rca:RCAFinding {id: $id})
	MERGE (fb:Feedback {id: randomUUID()})
	SET fb.timestamp      = datetime(),
		fb.false_positive = $fp,
		fb.comment        = $comment
	MERGE (fb)-[:FOR]->(rca)
	RETURN rca.type AS type
	`,
			map[string]any{
				"id":      req.IncidentID,
				"fp":      req.IsFalsePositive,
				"comment": req.Comment,
			},
			neo4j.EagerResultTransformer,
			neo4j.ExecuteQueryWithDatabase("neo4j"),
		)
		if err != nil {
			log.Printf("feedback error: %v", err)
			http.Error(w, "failed to store feedback", http.StatusInternalServerError)
			return
		}
		if len(result.Records) == 0 {
			http.Error(w, "incident not found", http.StatusNotFound)
			return
		}

		ruleTypeAny, _ := result.Records[0].Get("type")
		ruleType := toString(ruleTypeAny)

		// Если это false positive — пробуем адаптировать пороги
		if req.IsFalsePositive && ruleType != "" {
			go s.TuneHeuristics(context.Background(), ruleType)
		}

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{
			"status":    "ok",
			"rule_type": ruleType,
		})
	}

	// Адаптация конфигурации эвристик на основе накопленных False Positive
	func (s *CorrelationService) TuneHeuristics(ctx context.Context, rcaType string) {
		s.mu.Lock()
		defer s.mu.Unlock()

		log.Printf("🧠 Tuning heuristics for type=%s based on false positives", rcaType)

		// 1) Смотрим, было ли достаточное количество FP за последние 24 часа
		result, err := neo4j.ExecuteQuery(
			ctx,
			s.driver,
			`
	MATCH (rca:RCAFinding {type: $type})<-[:FOR]-(fb:Feedback)
	WHERE fb.false_positive = true
	AND fb.timestamp > datetime() - duration('P1D')
	RETURN count(fb) AS fp_count
	`,
			map[string]any{"type": rcaType},
			neo4j.EagerResultTransformer,
			neo4j.ExecuteQueryWithDatabase("neo4j"),
		)
		if err != nil {
			log.Printf("TuneHeuristics count error: %v", err)
			return
		}
		if len(result.Records) == 0 {
			return
		}

		fpAny, _ := result.Records[0].Get("fp_count")
		fp := int(toFloat64(fpAny))
		if fp < 3 {
			// Пока мало примеров ложных срабатываний — не трогаем
			log.Printf("TuneHeuristics: only %d false positives for %s, skipping", fp, rcaType)
			return
		}

		// 2) Увеличиваем порог confidence на 0.05 в ThresholdConfig в Neo4j
		result2, err := neo4j.ExecuteQuery(
			ctx,
			s.driver,
			`
	MATCH (cfg:ThresholdConfig {heuristic: $type, parameter: 'confidence'})
	SET cfg.value = least(cfg.value + 0.05, 0.99),
		cfg.last_updated = datetime()
	RETURN cfg.value AS new_value
	`,
			map[string]any{"type": rcaType},
			neo4j.EagerResultTransformer,
			neo4j.ExecuteQueryWithDatabase("neo4j"),
		)
		if err != nil {
			log.Printf("TuneHeuristics update error: %v", err)
			return
		}
		if len(result2.Records) == 0 {
			log.Printf("TuneHeuristics: no ThresholdConfig found for %s.confidence", rcaType)
			return
		}

		newValAny, _ := result2.Records[0].Get("new_value")
		newVal := toFloat64(newValAny)

		// 3) Обновляем конфиг в памяти, чтобы не ждать рестарта/релода
		if h, ok := s.heuristics.Heuristics[rcaType]; ok {
			h["confidence"] = newVal
			s.heuristics.Heuristics[rcaType] = h
			log.Printf("✅ Updated in-memory confidence for heuristic '%s' to %.2f", rcaType, newVal)
		} else {
			log.Printf("TuneHeuristics: heuristic '%s' not found in in-memory config", rcaType)
		}
	}


	for _, rec := range result.Records {
		name, _ := rec.Get("name")
		latency, _ := rec.Get("latency")
		errorRate, _ := rec.Get("error_rate")
		cpu, _ := rec.Get("cpu")
		memory, _ := rec.Get("memory")

		payload := map[string]interface{}{
			"service_name": name,
			"p99_latency":  toFloat64(latency),
			"error_rate":   toFloat64(errorRate),
			"cpu_usage":    toFloat64(cpu),
			"memory_usage": toFloat64(memory),
		}

		body, _ := json.Marshal(payload)
		resp, err := http.Post(mlURL+"/predict", "application/json", bytes.NewBuffer(body))
		if err != nil {
			// Silent fail if ML service is down
			continue
		}
		defer resp.Body.Close()

		var mlResult map[string]interface{}
		json.NewDecoder(resp.Body).Decode(&mlResult)

		if isAnomaly, ok := mlResult["is_anomaly"].(bool); ok && isAnomaly {
			confidence := toFloat64(mlResult["confidence"])
			s.createMLAnomalyIncident(toString(name), confidence)
		}
	}
}

func (s *CorrelationService) createMLAnomalyIncident(serviceName string, confidence float64) {
	ctx := context.Background()
	ts := time.Now().UTC().Format(time.RFC3339Nano)

	id := fmt.Sprintf("ml_anomaly_%s_%d", serviceName, time.Now().Unix())

	_, _ = neo4j.ExecuteQuery(ctx, s.driver,
		`CREATE (rca:RCAFinding {
           id: $id,
           type: 'ml_anomaly',
           description: 'ML-detected anomaly in service ' + $service,
           severity: 'high',
           confidence: $confidence,
           timestamp: datetime($ts),
           status: 'new',
           root_cause_service: $service,
           detection_method: 'isolation_forest'
         })`,
		map[string]any{
			"id":         id,
			"service":    serviceName,
			"confidence": confidence,
			"ts":         ts,
		},
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase("neo4j"),
	)
	log.Printf("Created ML anomaly incident for service %s (confidence: %.2f)", serviceName, confidence)

	// TRIGGER REMEDIATION
	s.publishIncidentToKafka(Incident{
		ID:         id,
		Type:       "ml_anomaly",
		Reason:     "Anomaly Detected",
		PodName:    serviceName,
		Severity:   "high",
		Confidence: confidence,
		Timestamp:  time.Now(),
	})
}

// =====================================================
// Background: Adaptive Thresholds
// =====================================================

func (s *CorrelationService) initThresholdConfig() {
	ctx := context.Background()

	for heuristic, params := range s.heuristics.Heuristics {
		for key, val := range params {
			_, _ = neo4j.ExecuteQuery(ctx, s.driver,
				`MERGE (cfg:ThresholdConfig {heuristic: $heuristic, parameter: $key})
				 ON CREATE SET cfg.value = $value, cfg.last_updated = datetime()`,
				map[string]any{
					"heuristic": heuristic,
					"key":       key,
					"value":     val,
				},
				neo4j.EagerResultTransformer,
				neo4j.ExecuteQueryWithDatabase("neo4j"),
			)
		}
	}
}

func (s *CorrelationService) AdaptThresholds() {
	ctx := context.Background()

	result, _ := neo4j.ExecuteQuery(ctx, s.driver,
		`MATCH (r:RCAFinding {type: 'latency_cascade'})
		 WHERE r.remediation_completed >= datetime() - duration('PT10M')
		   AND r.remediation_success = true
		 RETURN count(*) AS cnt`,
		nil,
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase("neo4j"),
	)

	if len(result.Records) > 0 {
		cnt, _ := result.Records[0].Get("cnt")
		if c, ok := cnt.(int64); ok && c > 5 {
			_, _ = neo4j.ExecuteQuery(ctx, s.driver,
				`MATCH (cfg:ThresholdConfig {heuristic: 'latency_cascade', parameter: 'db_p99_latency'})
				 SET cfg.value = cfg.value * 1.05,
				     cfg.last_updated = datetime()
				 RETURN cfg.value AS new_value`,
				nil,
				neo4j.EagerResultTransformer,
				neo4j.ExecuteQueryWithDatabase("neo4j"),
			)
			log.Println("Adapted threshold for latency_cascade db_p99_latency (+5%)")
		}
	}
}

// =====================================================
// REST API
// =====================================================

func (s *CorrelationService) GetIncidents(limit int) ([]Incident, error) {
	ctx := context.Background()

	result, err := neo4j.ExecuteQuery(
		ctx,
		s.driver,
		`
MATCH (rca:RCAFinding)
RETURN rca.id as id, 
       rca.type as type, 
       rca.confidence as confidence,
       rca.timestamp as timestamp, 
       rca.description as description,
       rca.severity as severity, 
       rca.status as status
ORDER BY rca.timestamp DESC
LIMIT $limit
`,
		map[string]any{"limit": limit},
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase("neo4j"),
	)
	if err != nil {
		return nil, err
	}

	var incidents []Incident
	for _, rec := range result.Records {
		id, _ := rec.Get("id")
		typ, _ := rec.Get("type")
		conf, _ := rec.Get("confidence")
		ts, _ := rec.Get("timestamp")
		desc, _ := rec.Get("description")
		sev, _ := rec.Get("severity")
		stat, _ := rec.Get("status")

		var timestamp time.Time
		if neo4jTime, ok := ts.(time.Time); ok {
			timestamp = neo4jTime
		} else {
			timestamp = time.Now()
		}

		incidents = append(incidents, Incident{
			ID:          toString(id),
			Type:        toString(typ),
			Confidence:  toFloat64(conf),
			Timestamp:   timestamp,
			Description: toString(desc),
			Severity:    toString(sev),
			Status:      toString(stat),
		})
	}

	return incidents, nil
}

func (s *CorrelationService) GetRCA(incidentID string) (map[string]interface{}, error) {
	ctx := context.Background()

	result, err := neo4j.ExecuteQuery(
		ctx,
		s.driver,
		`
MATCH (rca:RCAFinding {id: $id})
OPTIONAL MATCH path = (rca)-[rels*1..3]->(node)
WITH rca,
     [n IN nodes(path) | {
       id: elementId(n), 
       labels: labels(n), 
       properties: properties(n)
     }] as nodes,
     [r IN rels(path) | {
       id: elementId(r), 
       type: type(r), 
       start: elementId(startNode(r)), 
       end: elementId(endNode(r)), 
       properties: properties(r)
     }] as relationships
RETURN rca, nodes, relationships
`,
		map[string]any{"id": incidentID},
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase("neo4j"),
	)
	if err != nil {
		return nil, err
	}

	if len(result.Records) == 0 {
		return nil, fmt.Errorf("incident not found")
	}

	rec := result.Records[0]
	rca, _ := rec.Get("rca")
	nodes, _ := rec.Get("nodes")
	rels, _ := rec.Get("relationships")

	return map[string]interface{}{
		"incident":      rca,
		"nodes":         nodes,
		"relationships": rels,
	}, nil
}

func (s *CorrelationService) GetCorrelations(limit int) ([]Correlation, error) {
	ctx := context.Background()

	result, err := neo4j.ExecuteQuery(
		ctx,
		s.driver,
		`
MATCH (e:EBPFEvent)-[r:CORRELATES_WITH]->(span:OTelSpan)
RETURN elementId(r) AS id, 
       e.id AS ebpf_event, 
       span.span_id AS otel_span,
       r.confidence AS confidence,
       r.timestamp AS timestamp
ORDER BY r.timestamp DESC
LIMIT $limit
`,
		map[string]any{"limit": limit},
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase("neo4j"),
	)
	if err != nil {
		return nil, err
	}

	var corrs []Correlation
	for _, rec := range result.Records {
		id, _ := rec.Get("id")
		ebpf, _ := rec.Get("ebpf_event")
		otel, _ := rec.Get("otel_span")
		conf, _ := rec.Get("confidence")
		ts, _ := rec.Get("timestamp")

		var timestamp time.Time
		if neo4jTime, ok := ts.(time.Time); ok {
			timestamp = neo4jTime
		} else {
			timestamp = time.Now()
		}

		corrs = append(corrs, Correlation{
			ID:         toString(id),
			EBPFEvent:  toString(ebpf),
			OTelSpan:   toString(otel),
			Confidence: toFloat64(conf),
			Timestamp:  timestamp,
		})
	}

	return corrs, nil
}

// =====================================================
// Kafka consumers
// =====================================================

func (s *CorrelationService) ConsumeEBPFEvents(brokers []string) {
	config := sarama.NewConfig()
	config.Consumer.Return.Errors = true
	consumer, err := sarama.NewConsumer(brokers, config)
	if err != nil {
		log.Printf("Failed to create Kafka consumer for eBPF: %v", err)
		return
	}
	defer consumer.Close()

	// Note: "telemetry.ebpf" matches vector-tetragon-shipper.yaml
	partitionConsumer, err := consumer.ConsumePartition("telemetry.ebpf", 0, sarama.OffsetNewest)
	if err != nil {
		log.Printf("Failed to consume partition for eBPF: %v", err)
		return
	}
	defer partitionConsumer.Close()

	log.Println("Started consuming eBPF events from Kafka")
	for msg := range partitionConsumer.Messages() {
		var event map[string]interface{}
		if err := json.Unmarshal(msg.Value, &event); err != nil {
			continue
		}
		if err := s.IngestEBPFEvent(event); err != nil {
			log.Printf("Failed to ingest eBPF event from Kafka: %v", err)
		}
	}
}

func (s *CorrelationService) ConsumeOTelSpans(brokers []string) {
	config := sarama.NewConfig()
	config.Consumer.Return.Errors = true
	consumer, err := sarama.NewConsumer(brokers, config)
	if err != nil {
		log.Printf("Failed to create Kafka consumer for OTel: %v", err)
		return
	}
	defer consumer.Close()

	partitionConsumer, err := consumer.ConsumePartition("otel-spans", 0, sarama.OffsetNewest)
	if err != nil {
		log.Printf("Failed to consume partition for OTel: %v", err)
		return
	}
	defer partitionConsumer.Close()

	log.Println("Started consuming OTel spans from Kafka")
	for msg := range partitionConsumer.Messages() {
		var span map[string]interface{}
		if err := json.Unmarshal(msg.Value, &span); err != nil {
			continue
		}
		if err := s.IngestOTelSpan(span); err != nil {
			log.Printf("Failed to ingest OTel span from Kafka: %v", err)
		}
	}
}

// =====================================================
// HTTP handlers
// =====================================================

func main() {
	neo4jURI := getEnv("NEO4J_URI", "bolt://neo4j.platform-neo4j.svc:7687")
	neo4jUser := getEnv("NEO4J_USER", "neo4j")
	neo4jPass := getEnv("NEO4J_PASSWORD", "password")
	heuristicsPath := getEnv("HEURISTICS_PATH", "/app/heuristics.yaml")
	kafkaBrokersStr := getEnv("KAFKA_BROKERS", "kafka-cluster-kafka-bootstrap.kafka.svc:9092")
	enableKafka := getEnv("ENABLE_KAFKA", "true") == "true"

	kafkaBrokers := strings.Split(kafkaBrokersStr, ",")

	service, err := NewCorrelationService(neo4jURI, neo4jUser, neo4jPass, heuristicsPath, kafkaBrokers)
	if err != nil {
		log.Fatal(err)
	}
	defer service.Close()

	service.initThresholdConfig()

	// Kafka consumers
	if enableKafka {
		go service.ConsumeEBPFEvents(kafkaBrokers)
		go service.ConsumeOTelSpans(kafkaBrokers)
		log.Println("Kafka consumers started")
	}

	// Background loops
	go func() {
		ticker := time.NewTicker(10 * time.Second)
		defer ticker.Stop()
		for range ticker.C {
			service.RunCorrelation()
		}
	}()

	go func() {
		ticker := time.NewTicker(20 * time.Second)
		defer ticker.Stop()
		for range ticker.C {
			service.RunRCAHeuristics()
		}
	}()

	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for range ticker.C {
			service.DetectMLAnomalies()
		}
	}()

	go func() {
		ticker := time.NewTicker(5 * time.Minute)
		defer ticker.Stop()
		for range ticker.C {
			service.AdaptThresholds()
		}
	}()

	// HTTP handlers
	http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("OK"))
	})

	http.HandleFunc("/v1/ebpf-event", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		var payload map[string]interface{}
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			http.Error(w, "invalid JSON", http.StatusBadRequest)
			return
		}
		if err := service.IngestEBPFEvent(payload); err != nil {
			log.Printf("failed to ingest eBPF event: %v", err)
			http.Error(w, "failed to ingest eBPF event", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{"status": "received"})
	})

	http.HandleFunc("/v1/otel-span", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		var payload map[string]interface{}
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			http.Error(w, "invalid JSON", http.StatusBadRequest)
			return
		}
		if err := service.IngestOTelSpan(payload); err != nil {
			log.Printf("failed to ingest OTel span: %v", err)
			http.Error(w, "failed to ingest OTel span", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{"status": "received"})
	})

	http.HandleFunc("/v1/correlations", func(w http.ResponseWriter, r *http.Request) {
		limit := 50
		if l := r.URL.Query().Get("limit"); l != "" {
			if parsed, err := strconv.Atoi(l); err == nil {
				limit = parsed
			}
		}

		corrs, err := service.GetCorrelations(limit)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]interface{}{
			"correlations": corrs,
			"total":        len(corrs),
		})
	})

	http.HandleFunc("/api/incidents", func(w http.ResponseWriter, r *http.Request) {
		limit := 50
		if l := r.URL.Query().Get("limit"); l != "" {
			if parsed, err := strconv.Atoi(l); err == nil {
				limit = parsed
			}
		}

		incidents, err := service.GetIncidents(limit)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]interface{}{
			"incidents": incidents,
			"total":     len(incidents),
		})
	})

	http.HandleFunc("/api/incidents/", func(w http.ResponseWriter, r *http.Request) {
		id := strings.TrimPrefix(r.URL.Path, "/api/incidents/")
		if id == "" {
			http.Error(w, "missing incident id", http.StatusBadRequest)
			return
		}
		rca, err := service.GetRCA(id)
		if err != nil {
			http.Error(w, err.Error(), http.StatusNotFound)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(rca)
	})

	// NEW: Feedback Loop endpoint
    http.HandleFunc("/api/feedback", service.HandleFeedback)

	log.Println("Starting AIOps correlator on :8080")
	log.Fatal(http.ListenAndServe(":8080", nil))
}

// =====================================================
// Utility functions
// =====================================================

func getEnv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func firstString(values ...interface{}) string {
	for _, v := range values {
		if s, ok := v.(string); ok && s != "" {
			return s
		}
	}
	return ""
}

func extractAttributes(span map[string]interface{}) map[string]interface{} {
	if attrs, ok := span["attributes"].(map[string]interface{}); ok {
		return attrs
	}
	return make(map[string]interface{})
}

func toString(v interface{}) string {
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

func toFloat64(v interface{}) float64 {
	switch val := v.(type) {
	case float64:
		return val
	case int:
		return float64(val)
	case int64:
		return float64(val)
	default:
		return 0.0
	}
}
