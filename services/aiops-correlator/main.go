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
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracegrpc"
	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	semconv "go.opentelemetry.io/otel/semconv/v1.21.0"
	"google.golang.org/grpc"
)

type TetragonEvent struct {
	Process struct {
		Executable string                 `json:"executable"`
		PID        int                    `json:"pid"`
		Container  string                 `json:"container_id"`
		K8s        map[string]interface{} `json:"k8s"`
	} `json:"process"`
	EventType string    `json:"event_type"`
	Timestamp time.Time `json:"timestamp"`
}

type OTelSpan struct {
	TraceID    string                 `json:"trace_id"`
	SpanID     string                 `json:"span_id"`
	Name       string                 `json:"name"`
	StartTime  int64                  `json:"start_time_unix_nano"`
	Attributes map[string]interface{} `json:"attributes"`
}

type Correlation struct {
	TetragonEvent TetragonEvent `json:"tetragon_event"`
	OTelSpan      OTelSpan      `json:"otel_span"`
	Confidence    float64       `json:"confidence"`
	Timestamp     time.Time     `json:"timestamp"`
}

type CorrelationService struct {
	driver neo4j.DriverWithContext
}

func NewCorrelationService(uri, username, password string) (*CorrelationService, error) {
	driver, err := neo4j.NewDriverWithContext(uri, neo4j.BasicAuth(username, password, ""))
	if err != nil {
		return nil, err
	}
	
	// Verify connectivity
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := driver.VerifyConnectivity(ctx); err != nil {
		return nil, fmt.Errorf("failed to connect to Neo4j: %v", err)
	}
	
	return &CorrelationService{driver: driver}, nil
}

func (s *CorrelationService) Close() {
	s.driver.Close(context.Background())
}

func (s *CorrelationService) StoreCorrelation(corr *Correlation) error {
	ctx := context.Background()
	
	_, err := s.driver.ExecuteQuery(ctx, `
		MERGE (s:Service {name: $service_name})
		MERGE (p:Process {name: $process_name, pid: $pid, container: $container})
		MERGE (e:Event {id: $event_id, type: $event_type, timestamp: $timestamp})
		MERGE (sp:Span {span_id: $span_id, trace_id: $trace_id, name: $span_name})
		
		MERGE (s)-[:HAS_PROCESS]->(p)
		MERGE (p)-[:GENERATED {confidence: $confidence}]->(e)
		MERGE (e)-[:CORRELATES_WITH {confidence: $confidence}]->(sp)
		MERGE (sp)-[:BELONGS_TO]->(s)
		
		SET e.executable = $executable,
		    sp.start_time = datetime($start_time),
		    sp.attributes = $attributes
	`, map[string]interface{}{
		"service_name":  corr.OTelSpan.Attributes["service.name"],
		"process_name":  corr.TetragonEvent.Process.Executable,
		"pid":           corr.TetragonEvent.Process.PID,
		"container":     corr.TetragonEvent.Process.Container,
		"event_id":      fmt.Sprintf("%s-%d", corr.TetragonEvent.Process.Executable, corr.TetragonEvent.Process.PID),
		"event_type":    corr.TetragonEvent.EventType,
		"timestamp":     corr.Timestamp,
		"span_id":       corr.OTelSpan.SpanID,
		"trace_id":      corr.OTelSpan.TraceID,
		"span_name":     corr.OTelSpan.Name,
		"confidence":    corr.Confidence,
		"executable":    corr.TetragonEvent.Process.Executable,
		"start_time":    time.Unix(0, corr.OTelSpan.StartTime).Format(time.RFC3339),
		"attributes":    corr.OTelSpan.Attributes,
	}, neo4j.EagerResultTransformer)
	
	return err
}

func (s *CorrelationService) ApplyRCAHeuristics() error {
	ctx := context.Background()
	
	// Heuristic 1: DB latency cascade
	_, err := s.driver.ExecuteQuery(ctx, `
		MATCH (db:Service {name: $db_service})-[:CALLS]->(api:Service)-[:CALLS]->(frontend:Service)
		WHERE db.p99_latency > $db_threshold AND api.p99_latency > $api_threshold 
		  AND frontend.error_rate > $frontend_threshold
		MERGE (rca:RCAFinding {
			id: randomUUID(),
			type: 'latency_cascade', 
			confidence: 0.85,
			timestamp: datetime(),
			description: 'Database latency causing API timeouts and frontend errors',
			severity: 'high',
			status: 'new'
		})
		MERGE (rca)-[:ROOT_CAUSE]->(db)
		MERGE (rca)-[:AFFECTS]->(api)
		MERGE (rca)-[:AFFECTS]->(frontend)
	`, map[string]interface{}{
		"db_service":        "postgresql",
		"db_threshold":      1000.0,  // ms
		"api_threshold":     2000.0,  // ms  
		"frontend_threshold": 0.05,   // 5%
	}, neo4j.EagerResultTransformer)
	
	if err != nil {
		return err
	}
	
	// Heuristic 2: OOM kill -> restart -> latency
	_, err = s.driver.ExecuteQuery(ctx, `
		MATCH (p:Process)-[:RUNS_ON]->(s:Service)
		WHERE p.oom_killed = true AND p.restart_count > 0 AND s.p99_latency > $threshold
		MERGE (rca:RCAFinding {
			id: randomUUID(),
			type: 'oom_restart_latency',
			confidence: 0.9, 
			timestamp: datetime(),
			description: 'Pod OOM causing restarts and latency degradation',
			severity: 'high',
			status: 'new'
		})
		MERGE (rca)-[:ROOT_CAUSE]->(p)
		MERGE (rca)-[:AFFECTS]->(s)
	`, map[string]interface{}{
		"threshold": 5000.0, // ms
	}, neo4j.EagerResultTransformer)
	
	return err
}

func (s *CorrelationService) GetIncidents(limit int) ([]map[string]interface{}, error) {
	ctx := context.Background()
	
	result, err := s.driver.ExecuteQuery(ctx, `
		MATCH (rca:RCAFinding)
		OPTIONAL MATCH (rca)-[:ROOT_CAUSE]->(cause)
		OPTIONAL MATCH (rca)-[:AFFECTS]->(affected)
		RETURN rca, cause, collect(affected) as affected_services
		ORDER BY rca.timestamp DESC
		LIMIT $limit
	`, map[string]interface{}{
		"limit": limit,
	}, neo4j.EagerResultTransformer)
	
	if err != nil {
		return nil, err
	}
	
	var incidents []map[string]interface{}
	for _, record := range result.Records {
		rcaNode, _ := record.Get("rca")
		causeNode, _ := record.Get("cause")
		affectedNodes, _ := record.Get("affected_services")
		
		incident := map[string]interface{}{
			"rca":              rcaNode.(neo4j.Node).Props,
			"root_cause":       causeNode.(neo4j.Node).Props,
			"affected_services": affectedNodes,
		}
		incidents = append(incidents, incident)
	}
	
	return incidents, nil
}

func initTracer() func(context.Context) error {
	exporter, err := otlptracegrpc.New(context.Background(),
		otlptracegrpc.WithInsecure(),
		otlptracegrpc.WithEndpoint("otel-collector:4317"),
	)
	if err != nil {
		log.Fatal(err)
	}
	
	tp := sdktrace.NewTracerProvider(
		sdktrace.WithBatcher(exporter),
		sdktrace.WithResource(resource.NewWithAttributes(
			semconv.SchemaURL,
			semconv.ServiceName("aiops-correlator"),
		)),
	)
	otel.SetTracerProvider(tp)
	otel.SetTextMapPropagator(propagation.NewCompositeTextMapPropagator(propagation.TraceContext{}))
	
	return tp.Shutdown
}

func main() {
	// Initialize tracing
	shutdown := initTracer()
	defer shutdown(context.Background())
	
	// Initialize Neo4j connection
	neo4jURI := os.Getenv("NEO4J_URI")
	if neo4jURI == "" {
		neo4jURI = "bolt://neo4j:7687"
	}
	neo4jUser := os.Getenv("NEO4J_USER")
	neo4jPassword := os.Getenv("NEO4J_PASSWORD")
	
	correlationService, err := NewCorrelationService(neo4jURI, neo4jUser, neo4jPassword)
	if err != nil {
		log.Fatal("Failed to create correlation service: ", err)
	}
	defer correlationService.Close()
	
	// HTTP handlers
	http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"status": "healthy"})
	})
	
	http.HandleFunc("/api/incidents", func(w http.ResponseWriter, r *http.Request) {
		limit := 50
		if l := r.URL.Query().Get("limit"); l != "" {
			fmt.Sscanf(l, "%d", &limit)
		}
		
		incidents, err := correlationService.GetIncidents(limit)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]interface{}{
			"incidents": incidents,
		})
	})
	
	http.HandleFunc("/api/correlate", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		
		var correlation Correlation
		if err := json.NewDecoder(r.Body).Decode(&correlation); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		
		if err := correlationService.StoreCorrelation(&correlation); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		
		w.WriteHeader(http.StatusCreated)
		json.NewEncoder(w).Encode(map[string]string{"status": "correlation_stored"})
	})
	
	http.HandleFunc("/api/rca/apply-heuristics", func(w http.ResponseWriter, r *http.Request) {
		if err := correlationService.ApplyRCAHeuristics(); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		
		json.NewEncoder(w).Encode(map[string]string{"status": "heuristics_applied"})
	})
	
	log.Println("Starting AIOps correlator on :8080")
	log.Fatal(http.ListenAndServe(":8080", nil))
}