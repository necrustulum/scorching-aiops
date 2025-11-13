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
)

type CorrelationService struct {
	driver neo4j.DriverWithContext
}

func NewCorrelationService(uri, username, password string) (*CorrelationService, error) {
	driver, err := neo4j.NewDriverWithContext(uri, neo4j.BasicAuth(username, password, ""))
	if err != nil {
		return nil, err
	}
	
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := driver.VerifyConnectivity(ctx); err != nil {
		return nil, fmt.Errorf("failed to connect to Neo4j: %v", err)
	}
	
	return &CorrelationService{driver: driver}, nil
}

func (s *CorrelationService) Close() {
	s.driver.Close(context.Background())
}

// ApplyRCAHeuristics применяет эвристики для автоматического определения root cause
func (s *CorrelationService) ApplyRCAHeuristics() error {
	ctx := context.Background()
	
	// Эвристика 1: Каскад задержек БД → API → Frontend
	_, err := s.driver.ExecuteQuery(ctx, `
		MATCH (db:Service)-[:CALLS]->(api:Service)-[:CALLS]->(frontend:Service)
		WHERE db.p99_latency > $db_threshold 
		  AND api.p99_latency > $api_threshold 
		  AND frontend.error_rate > $frontend_threshold
		AND NOT EXISTS {
			MATCH (rca:RCAFinding)-[:ROOT_CAUSE]->(db) 
			WHERE rca.timestamp > datetime()-duration('PT30M')
		}
		MERGE (rca:RCAFinding {
			id: randomUUID(),
			type: 'latency_cascade', 
			confidence: 0.85,
			timestamp: datetime(),
			description: 'Database latency (' + toString(db.p99_latency) + 'ms) causing API timeouts (' + toString(api.p99_latency) + 'ms) and frontend errors (' + toString(frontend.error_rate*100) + '%)',
			severity: 'high',
			status: 'new'
		})
		MERGE (rca)-[:ROOT_CAUSE {confidence: 0.85}]->(db)
		MERGE (rca)-[:AFFECTS]->(api)
		MERGE (rca)-[:AFFECTS]->(frontend)
		RETURN rca.id as incident_id
	`, map[string]interface{}{
		"db_threshold":      1000.0,  // ms
		"api_threshold":     2000.0,  // ms
		"frontend_threshold": 0.05,   // 5%
	}, neo4j.EagerResultTransformer)
	
	if err != nil {
		log.Printf("Error applying latency cascade heuristic: %v", err)
	}

	// Эвристика 2: OOMKill → Pod Restart → Latency Degradation
	_, err = s.driver.ExecuteQuery(ctx, `
		MATCH (p:Process)-[:RUNS_ON]->(s:Service)
		WHERE p.oom_killed = true 
		  AND p.restart_count > 0 
		  AND s.p99_latency > $threshold
		AND NOT EXISTS {
			MATCH (rca:RCAFinding)-[:ROOT_CAUSE]->(p) 
			WHERE rca.timestamp > datetime()-duration('PT30M')
		}
		MERGE (rca:RCAFinding {
			id: randomUUID(),
			type: 'oom_restart_latency',
			confidence: 0.92, 
			timestamp: datetime(),
			description: 'Pod OOM causing ' + toString(p.restart_count) + ' restarts and latency degradation (' + toString(s.p99_latency) + 'ms)',
			severity: 'high',
			status: 'new'
		})
		MERGE (rca)-[:ROOT_CAUSE {confidence: 0.92}]->(p)
		MERGE (rca)-[:AFFECTS]->(s)
		RETURN rca.id as incident_id
	`, map[string]interface{}{
		"threshold": 5000.0, // ms
	}, neo4j.EagerResultTransformer)
	
	if err != nil {
		log.Printf("Error applying OOM restart heuristic: %v", err)
	}

	// Эвристика 3: TCP Connection Issues → Service Unavailability
	_, err = s.driver.ExecuteQuery(ctx, `
		MATCH (src:Service)-[call:CALLS]->(dst:Service)
		WHERE call.tcp_retransmits > $retransmit_threshold
		  AND call.error_rate > $error_threshold
		  AND dst.availability < $availability_threshold
		AND NOT EXISTS {
			MATCH (rca:RCAFinding)-[:ROOT_CAUSE]->(src) 
			WHERE rca.timestamp > datetime()-duration('PT30M')
		}
		MERGE (rca:RCAFinding {
			id: randomUUID(),
			type: 'network_retransmission',
			confidence: 0.78,
			timestamp: datetime(),
			description: 'High TCP retransmissions (' + toString(call.tcp_retransmits) + '%) causing service unavailability (' + toString(dst.availability*100) + '%)',
			severity: 'medium',
			status: 'new'
		})
		MERGE (rca)-[:ROOT_CAUSE {confidence: 0.78}]->(src)
		MERGE (rca)-[:AFFECTS]->(dst)
		RETURN rca.id as incident_id
	`, map[string]interface{}{
		"retransmit_threshold": 0.10,    // 10% retransmits
		"error_threshold":      0.15,    // 15% errors
		"availability_threshold": 0.95,  // 95% availability
	}, neo4j.EagerResultTransformer)
	
	return err
}

// GetIncidents возвращает список инцидентов с RCA findings
func (s *CorrelationService) GetIncidents(limit int, status string) ([]map[string]interface{}, error) {
	ctx := context.Background()
	
	query := `
		MATCH (rca:RCAFinding)
		WHERE $status IS NULL OR rca.status = $status
		OPTIONAL MATCH (rca)-[:ROOT_CAUSE]->(cause)
		OPTIONAL MATCH (rca)-[:AFFECTS]->(affected)
		RETURN rca, 
		       cause, 
		       collect(DISTINCT affected) as affected_services,
		       [(rca)-[:ROOT_CAUSE]->(cause) | cause.name] as root_cause_names
		ORDER BY rca.timestamp DESC
		LIMIT $limit
	`
	
	result, err := s.driver.ExecuteQuery(ctx, query, map[string]interface{}{
		"limit":  limit,
		"status": status,
	}, neo4j.EagerResultTransformer)
	
	if err != nil {
		return nil, err
	}
	
	var incidents []map[string]interface{}
	for _, record := range result.Records {
		rcaNode, _ := record.Get("rca")
		causeNode, _ := record.Get("cause")
		affectedNodes, _ := record.Get("affected_services")
		rootCauseNames, _ := record.Get("root_cause_names")
		
		rca := rcaNode.(neo4j.Node).Props
		incident := map[string]interface{}{
			"id":                    rca["id"],
			"type":                  rca["type"],
			"confidence":            rca["confidence"],
			"timestamp":             rca["timestamp"].(neo4j.LocalDateTime).Time().Format(time.RFC3339),
			"description":           rca["description"],
			"severity":              rca["severity"],
			"status":                rca["status"],
			"root_cause":            causeNode.(neo4j.Node).Props,
			"affected_services":     affectedNodes,
			"root_cause_names":      rootCauseNames,
		}
		incidents = append(incidents, incident)
	}
	
	return incidents, nil
}

// GetRCAGraph возвращает полный граф RCA для инцидента
func (s *CorrelationService) GetRCAGraph(incidentID string) (map[string]interface{}, error) {
	ctx := context.Background()
	
	query := `
		MATCH (rca:RCAFinding {id: $incident_id})
		OPTIONAL MATCH path = (rca)-[rels*1..3]->(node)
		WITH rca, 
		     [n IN nodes(path) | n] as all_nodes,
		     [r IN rels | r] as all_rels
		RETURN rca,
		       REDUCE(s = [], n IN all_nodes | s + n) as nodes,
		       REDUCE(s = [], r IN all_rels | s + r) as relationships
	`
	
	result, err := s.driver.ExecuteQuery(ctx, query, map[string]interface{}{
		"incident_id": incidentID,
	}, neo4j.EagerResultTransformer)
	
	if err != nil {
		return nil, err
	}
	
	if len(result.Records) == 0 {
		return nil, fmt.Errorf("incident not found: %s", incidentID)
	}
	
	record := result.Records[0]
	rcaNode, _ := record.Get("rca")
	nodes, _ := record.Get("nodes")
	relationships, _ := record.Get("relationships")
	
	nodesList := nodes.([]interface{})
	relsList := relationships.([]interface{})
	
	graphNodes := make([]map[string]interface{}, 0)
	graphRels := make([]map[string]interface{}, 0)
	nodeIDs := make(map[int64]bool)
	
	// Добавляем корневой RCA узел
	rca := rcaNode.(neo4j.Node)
	graphNodes = append(graphNodes, map[string]interface{}{
		"id":    rca.ElementId,
		"labels": rca.Labels,
		"properties": rca.Props,
	})
	nodeIDs[rca.Id] = true
	
	// Обрабатываем все узлы графа
	for _, node := range nodesList {
		n := node.(neo4j.Node)
		if !nodeIDs[n.Id] {
			graphNodes = append(graphNodes, map[string]interface{}{
				"id":    n.ElementId,
				"labels": n.Labels,
				"properties": n.Props,
			})
			nodeIDs[n.Id] = true
		}
	}
	
	// Обрабатываем все отношения
	for _, rel := range relsList {
		r := rel.(neo4j.Relationship)
		graphRels = append(graphRels, map[string]interface{}{
			"id":    r.ElementId,
			"type":  r.Type,
			"start": r.StartElementId,
			"end":   r.EndElementId,
			"properties": r.Props,
		})
	}
	
	return map[string]interface{}{
		"incident": rca.Props,
		"nodes":    graphNodes,
		"relationships": graphRels,
	}, nil
}

func main() {
	// Инициализация Neo4j
	neo4jURI := os.Getenv("NEO4J_URI")
	if neo4jURI == "" {
		neo4jURI = "bolt://neo4j.platform-neo4j.svc:7687"
	}
	neo4jUser := os.Getenv("NEO4J_USER")
	neo4jPassword := os.Getenv("NEO4J_PASSWORD")
	
	correlationService, err := NewCorrelationService(neo4jURI, neo4jUser, neo4jPassword)
	if err != nil {
		log.Fatal("Failed to create correlation service: ", err)
	}
	defer correlationService.Close()
	
	// HTTP обработчики
	http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"status": "healthy"})
	})
	
	http.HandleFunc("/api/incidents", func(w http.ResponseWriter, r *http.Request) {
		limit := 50
		if l := r.URL.Query().Get("limit"); l != "" {
			fmt.Sscanf(l, "%d", &limit)
		}
		status := r.URL.Query().Get("status")
		
		incidents, err := correlationService.GetIncidents(limit, status)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]interface{}{
			"incidents": incidents,
			"count":     len(incidents),
		})
	})
	
	http.HandleFunc("/api/incidents/", func(w http.ResponseWriter, r *http.Request) {
		incidentID := r.URL.Path[len("/api/incidents/"):]
		
		graph, err := correlationService.GetRCAGraph(incidentID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusNotFound)
			return
		}
		
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(graph)
	})
	
	http.HandleFunc("/api/rca/apply-heuristics", func(w http.ResponseWriter, r *http.Request) {
		if err := correlationService.ApplyRCAHeuristics(); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		
		json.NewEncoder(w).Encode(map[string]string{
			"status": "heuristics_applied",
			"timestamp": time.Now().Format(time.RFC3339),
		})
	})
	
	// Запуск периодического применения эвристик
	go func() {
		ticker := time.NewTicker(2 * time.Minute)
		defer ticker.Stop()
		
		for range ticker.C {
			if err := correlationService.ApplyRCAHeuristics(); err != nil {
				log.Printf("Periodic RCA heuristics failed: %v", err)
			} else {
				log.Println("Periodic RCA heuristics applied successfully")
			}
		}
	}()
	
	log.Println("Starting AIOps correlator on :8080")
	log.Fatal(http.ListenAndServe(":8080", nil))
}