package main

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/ClickHouse/clickhouse-go/v2"
	"github.com/neo4j/neo4j-go-driver/v5/neo4j"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
)

var (
	rcaRequests = prometheus.NewCounterVec(
		prometheus.CounterOpts{Name: "rca_requests_total", Help: "Total RCA requests"},
		[]string{"status"},
	)
	rcaLatency = prometheus.NewHistogramVec(
		prometheus.HistogramOpts{Name: "rca_latency_seconds", Help: "RCA latency"},
		[]string{"service"},
	)
)

func init() {
	prometheus.MustRegister(rcaRequests, rcaLatency)
}

func main() {
	ctx := context.Background()

	// ClickHouse
	chConn, err := clickhouse.Open(&clickhouse.Options{
		Addr: []string{"clickhouse.platform-clickhouse.svc:9000"},
		Auth: clickhouse.Auth{
			Database: "otel",
			Username: os.Getenv("CLICKHOUSE_USERNAME"),
			Password: os.Getenv("CLICKHOUSE_PASSWORD"),
		},
	})
	if err != nil {
		log.Fatal("ClickHouse:", err)
	}
	defer chConn.Close()

	// Neo4j
	neo4jDriver, err := neo4j.NewDriverWithContext(
		os.Getenv("NEO4J_URI"),
		neo4j.BasicAuth(os.Getenv("NEO4J_USER"), os.Getenv("NEO4J_PASS"), ""),
	)
	if err != nil {
		log.Fatal("Neo4j:", err)
	}
	defer neo4jDriver.Close(ctx)

	// HTTP handlers
	http.Handle("/metrics", promhttp.Handler())
	http.HandleFunc("/api/incidents/rca", func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		defer func() {
			rcaLatency.WithLabelValues("correlator").Observe(time.Since(start).Seconds())
		}()

		incidentID := r.PathValue("id")
		if incidentID == "" {
			rcaRequests.WithLabelValues("400").Inc()
			http.Error(w, "missing id", 400)
			return
		}

		// Query ClickHouse for traces near incident
		var traceID string
		row := chConn.QueryRow(ctx, "SELECT TraceId FROM otel.otel_traces WHERE SpanAttributes['incident.id'] = ? LIMIT 1", incidentID)
		if err := row.Scan(&traceID); err != nil {
			rcaRequests.WithLabelValues("404").Inc()
			http.Error(w, "not found", 404)
			return
		}

		// Find root cause in Neo4j
		session := neo4jDriver.NewSession(ctx, neo4j.SessionConfig{AccessMode: neo4j.AccessModeRead})
		defer session.Close(ctx)

		result, err := session.ExecuteRead(ctx, func(tx neo4j.ManagedTransaction) (interface{}, error) {
			rec, err := tx.Run(ctx,
				"MATCH (i:Incident {id: $id})-[:ROOT_CAUSE]->(rc) RETURN rc.service, rc.confidence",
				map[string]interface{}{"id": incidentID})
			if err != nil {
				return nil, err
			}
			if rec.Next(ctx) {
				return map[string]interface{}{
					"service":    rec.Record().Values[0],
					"confidence": rec.Record().Values[1],
				}, nil
			}
			return nil, nil
		})
		if err != nil {
			rcaRequests.WithLabelValues("500").Inc()
			http.Error(w, "graph error", 500)
			return
		}

		rcaRequests.WithLabelValues("200").Inc()
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"incident_id":"%s","root_cause":%v}`, incidentID, result)
	})

	http.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) })

	addr := ":8080"
	log.Printf("[correlator] listening on %s", addr)
	log.Fatal(http.ListenAndServe(addr, nil))
}
