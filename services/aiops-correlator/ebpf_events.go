package main

import (
	"context"
	"encoding/json"
	"log"
	"time"

	"github.com/neo4j/neo4j-go-driver/v5/neo4j"
	"github.com/segmentio/kafka-go"
)

type EbpfEvent struct {
	Timestamp time.Time         `json:"timestamp"`
	Namespace string            `json:"namespace"`
	Pod       string            `json:"pod"`
	Node      string            `json:"node"`
	Service   string            `json:"service"`
	EventType string            `json:"event_type"`
	Value     float64           `json:"value"`
	Labels    map[string]string `json:"labels"`
	Source    string            `json:"source"`
}

type EbpfIngestor struct {
	reader *kafka.Reader
	driver neo4j.DriverWithContext
}

func NewEbpfIngestor(brokers []string, topic, groupID string, driver neo4j.DriverWithContext) *EbpfIngestor {
	r := kafka.NewReader(kafka.ReaderConfig{
		Brokers:  brokers,
		Topic:    topic,
		GroupID:  groupID,
		MinBytes: 1e3,
		MaxBytes: 1e6,
	})
	return &EbpfIngestor{
		reader: r,
		driver: driver,
	}
}

func (e *EbpfIngestor) Start(ctx context.Context) {
	log.Printf("[ebpf-ingestor] starting consumer...")
	for {
		m, err := e.reader.ReadMessage(ctx)
		if err != nil {
			if ctx.Err() != nil {
				log.Printf("[ebpf-ingestor] context canceled, stopping")
				return
			}
			log.Printf("[ebpf-ingestor] read error: %v", err)
			continue
		}
		var ev EbpfEvent
		if err := json.Unmarshal(m.Value, &ev); err != nil {
			log.Printf("[ebpf-ingestor] unmarshal error: %v", err)
			continue
		}
		if err := e.writeToNeo4j(ctx, &ev); err != nil {
			log.Printf("[ebpf-ingestor] neo4j error: %v", err)
		}
	}
}

func (e *EbpfIngestor) writeToNeo4j(ctx context.Context, ev *EbpfEvent) error {
	session := e.driver.NewSession(ctx, neo4j.SessionConfig{AccessMode: neo4j.AccessModeWrite})
	defer session.Close(ctx)

	_, err := session.ExecuteWrite(ctx, func(tx neo4j.ManagedTransaction) (any, error) {
		params := map[string]any{
			"ns":      ev.Namespace,
			"pod":     ev.Pod,
			"node":    ev.Node,
			"service": ev.Service,
			"etype":   ev.EventType,
			"ts":      ev.Timestamp,
			"value":   ev.Value,
			"labels":  ev.Labels,
			"source":  ev.Source,
		}

		cypher := `
MERGE (s:Service { name: $service, namespace: $ns })
MERGE (p:Pod { name: $pod, namespace: $ns })
MERGE (n:Node { name: $node })
MERGE (s)-[:RUNS_ON]->(n)
MERGE (p)-[:BELONGS_TO]->(s)
MERGE (e:EbpfEvent {
  pod: $pod,
  namespace: $ns,
  event_type: $etype,
  ts: $ts
})
SET e.value = $value,
    e.source = $source,
    e.labels = $labels

MERGE (e)-[:AFFECTS_POD]->(p)
MERGE (e)-[:AFFECTS_SERVICE]->(s)
RETURN e
`
		_, err := tx.Run(ctx, cypher, params)
		return nil, err
	})
	return err
}
