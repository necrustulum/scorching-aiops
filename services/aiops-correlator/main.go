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

type Incident struct {
	ID          string    `json:"id"`
	Type        string    `json:"type"`
	Confidence  float64   `json:"confidence"`
	Timestamp   time.Time `json:"timestamp"`
	Description string    `json:"description"`
	Severity    string    `json:"severity"`
	Status      string    `json:"status"`
}

func NewCorrelationService(uri, username, password string) (*CorrelationService, error) {
	driver, err := neo4j.NewDriverWithContext(uri, neo4j.BasicAuth(username, password, ""))
	if err != nil {
		return nil, err
	}
	return &CorrelationService{driver: driver}, nil
}

func (s *CorrelationService) Close() {
	s.driver.Close(context.Background())
}

func (s *CorrelationService) GetIncidents(limit int) ([]Incident, error) {
	ctx := context.Background()
	session := s.driver.NewSession(ctx, neo4j.SessionConfig{})
	defer session.Close(ctx)

	result, err := session.Run(ctx,
		`MATCH (rca:RCAFinding) 
		 RETURN rca.id as id, rca.type as type, rca.confidence as confidence,
		        rca.timestamp as timestamp, rca.description as description,
		        rca.severity as severity, rca.status as status
		 ORDER BY rca.timestamp DESC
		 LIMIT $limit`,
		map[string]interface{}{"limit": limit})
	if err != nil {
		return nil, err
	}

	var incidents []Incident
	for result.Next(ctx) {
		record := result.Record()
		incident := Incident{
			ID:          record.Values[0].(string),
			Type:        record.Values[1].(string),
			Confidence:  record.Values[2].(float64),
			Timestamp:   record.Values[3].(time.Time),
			Description: record.Values[4].(string),
			Severity:    record.Values[5].(string),
			Status:      record.Values[6].(string),
		}
		incidents = append(incidents, incident)
	}

	return incidents, nil
}

func (s *CorrelationService) GetRCA(incidentID string) (map[string]interface{}, error) {
	ctx := context.Background()
	session := s.driver.NewSession(ctx, neo4j.SessionConfig{})
	defer session.Close(ctx)

	result, err := session.Run(ctx,
		`MATCH (rca:RCAFinding {id: $id})
		 OPTIONAL MATCH path = (rca)-[rels*1..3]->(node)
		 RETURN rca, 
		        [n IN nodes(path) | {id: elementId(n), labels: labels(n), properties: properties(n)}] as nodes,
		        [r IN rels(path) | {id: elementId(r), type: type(r), start: elementId(startNode(r)), end: elementId(endNode(r)), properties: properties(r)}] as relationships`,
		map[string]interface{}{"id": incidentID})
	if err != nil {
		return nil, err
	}

	if result.Next(ctx) {
		record := result.Record()
		return map[string]interface{}{
			"incident":       record.Values[0],
			"nodes":          record.Values[1],
			"relationships":  record.Values[2],
		}, nil
	}

	return nil, fmt.Errorf("incident not found")
}

func main() {
	// Initialize Neo4j connection
	neo4jURI := os.Getenv("NEO4J_URI")
	if neo4jURI == "" {
		neo4jURI = "bolt://neo4j.platform-neo4j.svc:7687"
	}
	
	service, err := NewCorrelationService(
		neo4jURI,
		os.Getenv("NEO4J_USER"),
		os.Getenv("NEO4J_PASSWORD"),
	)
	if err != nil {
		log.Fatal(err)
	}
	defer service.Close()

	// HTTP routes
	http.HandleFunc("/api/incidents", func(w http.ResponseWriter, r *http.Request) {
		limit := 50
		if l := r.URL.Query().Get("limit"); l != "" {
			fmt.Sscanf(l, "%d", &limit)
		}

		incidents, err := service.GetIncidents(limit)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]interface{}{"incidents": incidents})
	})

	http.HandleFunc("/api/incidents/", func(w http.ResponseWriter, r *http.Request) {
		id := r.URL.Path[len("/api/incidents/"):]
		rca, err := service.GetRCA(id)
		if err != nil {
			http.Error(w, err.Error(), http.StatusNotFound)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(rca)
	})

	http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		w.Write([]byte("OK"))
	})

	log.Println("Starting AIOps correlator on :8080")
	log.Fatal(http.ListenAndServe(":8080", nil))
}