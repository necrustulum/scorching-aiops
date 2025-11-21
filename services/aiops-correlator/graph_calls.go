// services/aiops-correlator/graph_calls.go
package main

import (
	"context"
	"log"

	neo4j "github.com/neo4j/neo4j-go-driver/v5/neo4j"
)

// Span — упрощённое представление трассы/спана,
// которое коррелятор использует для построения сервисного графа.
type Span struct {
	ServiceName string            `json:"service_name"`
	Attributes  map[string]string `json:"attributes"`
}

// Correlator инкапсулирует работу с Neo4j для построения
// причинно-следственных/корреляционных связей между сервисами.
type Correlator struct {
	driver neo4j.DriverWithContext
	dbName string
}

// NewCorrelator создаёт новый экземпляр коррелятора поверх существующего драйвера Neo4j.
func NewCorrelator(driver neo4j.DriverWithContext, dbName string) *Correlator {
	return &Correlator{
		driver: driver,
		dbName: dbName,
	}
}

// IngestSpan — точка входа для обработки одного спана.
// Её удобно вызывать из основного консьюмера Kafka / HTTP‑хендлера.
func (c *Correlator) IngestSpan(ctx context.Context, span Span) {
	// Обновляем/создаём узел сервиса.
	if err := c.upsertServiceNode(ctx, span.ServiceName); err != nil {
		log.Printf("failed to upsert service node %q: %v", span.ServiceName, err)
	}

	// Строим ребро CALLS, если в атрибутах есть информация о вызываемом сервисе.
	if err := c.ingestCallsEdge(ctx, span); err != nil {
		log.Printf("failed to upsert CALLS edge for %q: %v", span.ServiceName, err)
	}
}

// upsertServiceNode гарантирует наличие узла :Service с именем serviceName.
func (c *Correlator) upsertServiceNode(ctx context.Context, serviceName string) error {
	if serviceName == "" {
		return nil
	}

	_, err := neo4j.ExecuteQuery(
		ctx,
		c.driver,
		`
MERGE (s:Service {name: $name})
ON CREATE SET
  s.firstSeen = timestamp()
SET
  s.lastSeen = timestamp()
`,
		map[string]any{
			"name": serviceName,
		},
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase(c.dbName),
	)
	return err
}

// ingestCallsEdge создаёт/обновляет ребро (:Service)-[:CALLS]->(:Service)
// на основе атрибутов спана (peer.service, net.peer.name и т.п.).
func (c *Correlator) ingestCallsEdge(ctx context.Context, span Span) error {
	if span.Attributes == nil {
		return nil
	}

	// Основной источник правды — peer.service (стандартный атрибут OTel).
	peer := span.Attributes["peer.service"]

	// Fallback: некоторые трейсы используют сетевые теги.
	if peer == "" {
		if svc := span.Attributes["net.peer.name"]; svc != "" {
			peer = svc
		}
	}
	if peer == "" {
		if svc := span.Attributes["http.host"]; svc != "" {
			peer = svc
		}
	}

	// Нечего строить, если не знаем целевой сервис
	// или источник совпадает с приёмником.
	if peer == "" || peer == span.ServiceName {
		return nil
	}

	// Убедимся, что целевой сервис тоже существует как узел.
	if err := c.upsertServiceNode(ctx, peer); err != nil {
		log.Printf("failed to upsert peer service node %q: %v", peer, err)
	}

	// Запишем статистику вызовов: счётчик, первое/последнее появление.
	_, err := neo4j.ExecuteQuery(
		ctx,
		c.driver,
		`
MERGE (src:Service {name: $src})
MERGE (dst:Service {name: $dst})
MERGE (src)-[r:CALLS]->(dst)
ON CREATE SET
  r.firstSeen = timestamp(),
  r.lastSeen  = timestamp(),
  r.callCount = 1
ON MATCH SET
  r.lastSeen  = timestamp(),
  r.callCount = coalesce(r.callCount, 0) + 1
`,
		map[string]any{
			"src": span.ServiceName,
			"dst": peer,
		},
		neo4j.EagerResultTransformer,
		neo4j.ExecuteQueryWithDatabase(c.dbName),
	)
	return err
}
