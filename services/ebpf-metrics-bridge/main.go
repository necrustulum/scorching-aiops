package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"strconv"
	"time"
)

type metricSample struct {
	Labels map[string]string
	Value  float64
}

func mustEnv(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	if def != "" {
		return def
	}
	log.Fatalf("env %s is required", key)
	return ""
}

func main() {
	promURL := mustEnv("PROMETHEUS_URL", "http://prometheus-server.platform-observability.svc.cluster.local:80")
	correlatorURL := mustEnv("CORRELATOR_URL", "http://aiops-correlator.platform-aiops-correlator.svc.cluster.local:8080/v1/ebpf-event")
	intervalStr := os.Getenv("POLL_INTERVAL_SECONDS")
	if intervalStr == "" {
		intervalStr = "30"
	}
	sec, err := strconv.Atoi(intervalStr)
	if err != nil || sec <= 0 {
		sec = 30
	}
	pollInterval := time.Duration(sec) * time.Second

	log.Printf("[ebpf-bridge] starting, prom=%s, correlator=%s, interval=%s", promURL, correlatorURL, pollInterval)

	ticker := time.NewTicker(pollInterval)
	defer ticker.Stop()

	for {
		if err := pollOnce(promURL, correlatorURL); err != nil {
			log.Printf("[ebpf-bridge] error: %v", err)
		}
		<-ticker.C
	}
}

func pollOnce(promURL, correlatorURL string) error {
	now := time.Now().UTC()

	type metricCfg struct {
		Query     string
		EventType string
	}

	metrics := []metricCfg{
		// Пример: число завершений процессов по данным Tetragon
		{Query: `tetragon_process_exit_total`, EventType: "process_exit"},
		// Пример: сетевые аномалии (ретрансмиты)
		{Query: `tetragon_tcp_retransmit_total`, EventType: "tcp_retransmit"},
	}

	for _, m := range metrics {
		samples, err := queryInstant(promURL, m.Query)
		if err != nil {
			log.Printf("[ebpf-bridge] prom query error for %s: %v", m.Query, err)
			continue
		}
		for _, s := range samples {
			ns := s.Labels["namespace"]
			pod := s.Labels["pod"]
			if ns == "" || pod == "" {
				continue
			}

			event := map[string]interface{}{
				"event_type": m.EventType,
				"value":      s.Value,
				"timestamp":  now.Format(time.RFC3339Nano),
				"k8s": map[string]interface{}{
					"namespace": ns,
					"pod": map[string]interface{}{
						"name": pod,
					},
				},
				"labels": s.Labels,
				"source": "tetragon_prometheus",
			}

			if err := postEvent(correlatorURL, event); err != nil {
				log.Printf("[ebpf-bridge] failed to send event for %s/%s: %v", ns, pod, err)
			}
		}
	}

	return nil
}

func queryInstant(promURL, query string) ([]metricSample, error) {
	req, err := http.NewRequest(http.MethodGet, promURL+"/api/v1/query", nil)
	if err != nil {
		return nil, err
	}
	q := req.URL.Query()
	q.Set("query", query)
	req.URL.RawQuery = q.Encode()

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	var r struct {
		Status string `json:"status"`
		Data   struct {
			ResultType string `json:"resultType"`
			Result     []struct {
				Metric map[string]string `json:"metric"`
				Value  []interface{}     `json:"value"`
			} `json:"result"`
		} `json:"data"`
	}

	if err := json.NewDecoder(resp.Body).Decode(&r); err != nil {
		return nil, err
	}
	if r.Status != "success" {
		return nil, nil
	}

	var out []metricSample
	for _, res := range r.Data.Result {
		if len(res.Value) != 2 {
			continue
		}
		valStr, ok := res.Value[1].(string)
		if !ok {
			continue
		}
		v, err := strconv.ParseFloat(valStr, 64)
		if err != nil {
			continue
		}
		out = append(out, metricSample{
			Labels: res.Metric,
			Value:  v,
		})
	}
	return out, nil
}

func postEvent(url string, payload map[string]interface{}) error {
	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequest(http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return fmt.Errorf("correlator returned status %s", resp.Status)
	}
	return nil
}
