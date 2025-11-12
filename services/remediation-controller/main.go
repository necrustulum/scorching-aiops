package main

import (
	"context"
	"log"
	"net/http"
	"time"

	"github.com/prometheus/client_golang/api"
	v1 "github.com/prometheus/client_golang/api/prometheus/v1"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"github.com/prometheus/common/model"
)

var (
	remediationAttempts = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "remediation_attempts_total",
		Help: "Total remediation attempts",
	}, []string{"action", "status"})
)

func init() {
	prometheus.MustRegister(remediationAttempts)
}

func canRollout() bool {
	// Prometheus client
	client, err := api.NewClient(api.Config{Address: "http://prometheus.platform-observability.svc:9090"})
	if err != nil {
		log.Printf("prometheus client error: %v", err)
		return false
	}
	v1api := v1.NewAPI(client)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	// Check p95 latency
	latencyQuery := `histogram_quantile(0.95, rate(http_request_duration_seconds_bucket[5m]))`
	result, _, err := v1api.Query(ctx, latencyQuery, time.Now())
	if err != nil {
		log.Printf("prometheus query error: %v", err)
		return false
	}
	if vec, ok := result.(model.Vector); ok && len(vec) > 0 {
		latency := float64(vec[0].Value)
		log.Printf("current p95 latency: %f", latency)
		if latency > 0.5 {
			return false
		}
	}

	// Check error rate
	errorQuery := `rate(http_requests_total{status=~"5.."}[5m]) / rate(http_requests_total[5m])`
	result, _, err = v1api.Query(ctx, errorQuery, time.Now())
	if err != nil {
		log.Printf("prometheus error rate query error: %v", err)
		return false
	}
	if vec, ok := result.(model.Vector); ok && len(vec) > 0 {
		errorRate := float64(vec[0].Value)
		log.Printf("current error rate: %f", errorRate)
		return errorRate < 0.05
	}

	return true
}

func handleRollout(w http.ResponseWriter, r *http.Request) {
	if !canRollout() {
		remediationAttempts.WithLabelValues("rollout", "blocked").Inc()
		http.Error(w, "guardrail: high latency or error rate detected", 423)
		return
	}

	remediationAttempts.WithLabelValues("rollout", "accepted").Inc()
	w.WriteHeader(202)
	w.Write([]byte(`{"status":"accepted"}`))
}

func main() {
	http.Handle("/metrics", promhttp.Handler())
	http.HandleFunc("/api/remediate/rollout", handleRollout)
	http.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) })

	log.Printf("[remediation-controller] listening on :8081")
	log.Fatal(http.ListenAndServe(":8081", nil))
}
