#!/usr/bin/env pwsh
# File: build-platform.ps1
# Usage: cd /path/to/refact && pwsh -File build-platform.ps1
# Создает/обновляет полную структуру AIOps платформы через GitOps

$ErrorActionPreference = "Stop"
$InformationPreference = "Continue"

function Write-Section([string]$msg) {
    Write-Host "`n=== $msg ===" -ForegroundColor Cyan
}

function Ensure-Directory([string]$path) {
    if (-not [string]::IsNullOrEmpty($path) -and -not (Test-Path -LiteralPath $path)) {
        New-Item -ItemType Directory -Path $path -Force | Out-Null
    }
}

function Write-File([string]$path, [string]$content) {
    $dir = Split-Path $path -Parent
    if (-not [string]::IsNullOrEmpty($dir)) {
        Ensure-Directory $dir
    }
    # Удаляем пробелы в конце строк для Kubernetes манифестов
    $normalized = $content -replace "`r`n", "`n" -replace " +\n", "`n"
    $normalized | Out-File -FilePath $path -Encoding utf8 -Force
    Write-Information "Создан файл: $path"
}

# =========================
# 0) Метаданные корневого уровня
# =========================
Write-Section "Создание корневых файлов проекта"

Write-File ".gitignore" @'
# Артефакты сборки
target/
dist/
*.exe
*.whl
*.tar
*.zip

# Python
__pycache__/
*.pyc
venv/
env/
*.egg-info/

# Node
node_modules/
package-lock.json
.next/

# IDE
.vscode/
.idea/
*.swp
*~

# Данные платформы
.perm_storage/
.cache/
.tmp/
*.log

# Секреты (используйте SealedSecrets)
secrets.yaml
secrets.unsealed.yaml
'@

Write-File "README-platform.md" @'
# AIOps Platform на базе Refact

Платформа GitOps для автономного реагирования на инциденты с RCA на eBPF+OTel.

## Быстрый старт

```bash
# Linux / WSL2
pwsh -File hack/install.ps1 -Mode demo -Domain aiops.local -RepoURL "https://github.com/YOUR_ORG/refact"

# Доступ
# Grafana: http://grafana.aiops.local  (admin/admin)
# Argo CD: https://argocd.aiops.local  (admin/argocd-server-pod-name)
# Neo4j: http://neo4j.aiops.local:7474 
```

## Архитектура

- **GitOps**: Argo CD ApplicationSet bootstrap
- **Наблюдаемость**: OTel → ClickHouse, Prometheus, Grafana
- **RCA**: eBPF (Tetragon) ↔ OTel корреляция → граф Neo4j
- **Ремедиация**: Argo Rollouts canary + плейбуки SOP
- **Агент**: Refact MCP сервер для использования инструментов
- **UI**: Next.js + FastAPI веб-панель
'@

# =========================
# 1) Bootstrap (ApplicationSet)
# =========================
Write-Section "Создание bootstrap ApplicationSet"

Ensure-Directory "apps/bootstrap"

Write-File "apps/bootstrap/applicationset.yaml" @'
apiVersion: argoproj.io/v1alpha1
kind: ApplicationSet
metadata:
  name: platform-root
  namespace: argocd
spec:
  generators:
  - list:
      elements:
      - name: observability
        path: apps/observability
      - name: clickhouse
        path: apps/clickhouse
      - name: tetragon
        path: apps/tetragon
      - name: tetragon-policy
        path: apps/tetragon-policy
      - name: neo4j
        path: apps/neo4j
      - name: aiops-correlator
        path: services/aiops-correlator/k8s
      - name: remediation-controller
        path: services/remediation-controller/k8s
      - name: agent-server
        path: apps/agent-server
      - name: webui-backend
        path: apps/webui/backend
      - name: webui-frontend
        path: apps/webui/frontend
  template:
    metadata:
      name: platform-{{name}}
    spec:
      project: default
      source:
        repoURL: REPO_URL_PLACEHOLDER
        targetRevision: HEAD
        path: '{{path}}'
      destination:
        server: 'https://kubernetes.default.svc'
        namespace: 'platform-{{name}}'
      syncPolicy:
        automated:
          prune: true
          selfHeal: true
        syncOptions:
        - CreateNamespace=true
'@

# =========================
# 2) ClickHouse (StatefulSet + Init Schema)
# =========================
Write-Section "Создание манифестов ClickHouse"

Ensure-Directory "apps/clickhouse"

Write-File "apps/clickhouse/clickhouse-auth.yaml" @'
apiVersion: v1
kind: Secret
metadata:
  name: clickhouse-auth
  namespace: platform-clickhouse
type: Opaque
stringData:
  username: default
  password: clickhouse_password
  dsn: tcp://default:clickhouse_password@clickhouse.platform-clickhouse.svc:9000?compress=lz4&async_insert=1&database=otel
'@

Write-File "apps/clickhouse/clickhouse.yaml" @'
apiVersion: v1
kind: Service
metadata:
  name: clickhouse
  namespace: platform-clickhouse
  labels: { app: clickhouse }
spec:
  selector: { app: clickhouse }
  ports:
  - { name: http, port: 8123, targetPort: 8123 }
  - { name: native, port: 9000, targetPort: 9000 }
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: clickhouse-config
  namespace: platform-clickhouse
data:
  config.xml: |
    <clickhouse>
      <logger><level>information</level></logger>
      <prometheus><endpoint>/metrics</endpoint><port>9363</port></prometheus>
    </clickhouse>
  init-otel-schema.sql: |
    CREATE DATABASE IF NOT EXISTS otel;
    CREATE TABLE IF NOT EXISTS otel.otel_traces (
      Timestamp DateTime64(9, 'UTC'),
      TraceId String,
      SpanId String,
      ParentSpanId String,
      ServiceName LowCardinality(String),
      OperationName LowCardinality(String),
      Duration Int64,
      StatusCode LowCardinality(String),
      StatusMessage String,
      ResourceAttributes Map(LowCardinality(String), String),
      SpanAttributes Map(LowCardinality(String), String),
      INDEX idx_trace_id TraceId TYPE tokenbf_v1(65536, 3, 0) GRANULARITY 1
    ) ENGINE = MergeTree()
    ORDER BY (ServiceName, Timestamp, TraceId)
    TTL Timestamp + INTERVAL 7 DAY
    SETTINGS index_granularity = 8192;
    
    CREATE TABLE IF NOT EXISTS otel.otel_metrics (
      Timestamp DateTime64(9, 'UTC'),
      ServiceName LowCardinality(String),
      MetricName LowCardinality(String),
      MetricType LowCardinality(String),
      Value Float64,
      Attributes Map(LowCardinality(String), String)
    ) ENGINE = MergeTree()
    ORDER BY (ServiceName, MetricName, Timestamp)
    TTL Timestamp + INTERVAL 7 DAY;
    
    CREATE TABLE IF NOT EXISTS otel.otel_logs (
      Timestamp DateTime64(9, 'UTC'),
      ServiceName LowCardinality(String),
      SeverityText LowCardinality(String),
      Body String,
      ResourceAttributes Map(LowCardinality(String), String),
      LogAttributes Map(LowCardinality(String), String)
    ) ENGINE = MergeTree()
    ORDER BY (ServiceName, Timestamp)
    TTL Timestamp + INTERVAL 3 DAY;
---
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: clickhouse
  namespace: platform-clickhouse
spec:
  serviceName: clickhouse
  replicas: 1
  podManagementPolicy: OrderedReady
  selector:
    matchLabels: { app: clickhouse }
  template:
    metadata: { labels: { app: clickhouse } }
    spec:
      securityContext:
        fsGroup: 101
        runAsNonRoot: true
        runAsUser: 101
      initContainers:
      - name: init-otel-schema
        image: clickhouse/clickhouse-server:24.3
        command:
        - /bin/bash
        - -c
        - |
          until clickhouse-client --host 127.0.0.1 --user default --password clickhouse_password --query "SELECT 1"; do sleep 2; done
          clickhouse-client --host 127.0.0.1 --user default --password clickhouse_password < /etc/clickhouse-server/init.d/init-otel-schema.sql
        env:
        - name: CLICKHOUSE_PASSWORD
          valueFrom: { secretKeyRef: { name: clickhouse-auth, key: password } }
        volumeMounts:
        - { name: config, mountPath: /etc/clickhouse-server/init.d }
      containers:
      - name: clickhouse
        image: clickhouse/clickhouse-server:24.3
        ports:
        - { containerPort: 8123 }
        - { containerPort: 9000 }
        env:
        - name: CLICKHOUSE_DB
          value: otel
        - name: CLICKHOUSE_USER
          valueFrom: { secretKeyRef: { name: clickhouse-auth, key: username } }
        - name: CLICKHOUSE_PASSWORD
          valueFrom: { secretKeyRef: { name: clickhouse-auth, key: password } }
        volumeMounts:
        - { name: data, mountPath: /var/lib/clickhouse }
        - { name: config, mountPath: /etc/clickhouse-server/config.d }
        readinessProbe:
          exec: { command: [ 'clickhouse-client', '--query', 'SELECT 1' ] }
          initialDelaySeconds: 10
          periodSeconds: 5
        livenessProbe:
          exec: { command: [ 'clickhouse-client', '--query', 'SELECT 1' ] }
          initialDelaySeconds: 30
          periodSeconds: 10
        resources:
          requests: { cpu: '200m', memory: '512Mi' }
          limits:   { cpu: '1000m', memory: '2Gi' }
      volumes:
      - name: config
        configMap: { name: clickhouse-config }
  volumeClaimTemplates:
  - metadata: { name: data }
    spec:
      accessModes: ['ReadWriteOnce']
      resources: { requests: { storage: 20Gi } }
---
apiVersion: monitoring.coreos.com/v1
kind: ServiceMonitor
metadata:
  name: clickhouse-metrics
  namespace: platform-clickhouse
spec:
  selector: { matchLabels: { app: clickhouse } }
  endpoints:
  - port: http
    path: /metrics
    interval: 30s
'@

# =========================
# 3) Наблюдаемость (OTel + Grafana + Prometheus)
# =========================
Write-Section "Создание стека наблюдаемости"

Ensure-Directory "apps/observability"

Write-File "apps/observability/clickhouse-auth.yaml" @'
apiVersion: v1
kind: Secret
metadata:
  name: clickhouse-auth
  namespace: platform-observability
type: Opaque
stringData:
  CH_USERNAME: default
  CH_PASSWORD: clickhouse_password
'@

Write-File "apps/observability/otel-collector.yaml" @'
apiVersion: v1
kind: ConfigMap
metadata:
  name: otel-collector-conf
  namespace: platform-observability
data:
  config.yaml: |
    receivers:
      otlp:
        protocols: { http: {}, grpc: {} }
      prometheus:
        config:
          scrape_configs:
          - job_name: 'clickhouse'
            static_configs:
            - targets: ['clickhouse.platform-clickhouse.svc:9363']
    processors:
      batch: { send_batch_size: 5000, timeout: 5s }
      memory_limiter: { check_interval: 1s, limit_mib: 1024 }
    exporters:
      logging: { loglevel: warn }
      clickhouse:
        endpoint: tcp://clickhouse.platform-clickhouse.svc:9000?compress=lz4&async_insert=1
        database: otel
        username: ${env:CH_USERNAME}
        password: ${env:CH_PASSWORD}
        create_schema: false
        timeout: 5s
    service:
      pipelines:
        traces:  { receivers: [otlp], processors: [memory_limiter, batch], exporters: [clickhouse, logging] }
        metrics: { receivers: [otlp, prometheus], processors: [memory_limiter, batch], exporters: [clickhouse, logging] }
        logs:    { receivers: [otlp], processors: [memory_limiter, batch], exporters: [clickhouse, logging] }
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: otel-collector
  namespace: platform-observability
spec:
  replicas: 1
  selector: { matchLabels: { app: otel-collector } }
  template:
    metadata: { labels: { app: otel-collector } }
    spec:
      containers:
      - name: otelcol
        image: otel/opentelemetry-collector-contrib:0.114.0
        args: ['--config=/conf/config.yaml']
        envFrom: [ { secretRef: { name: clickhouse-auth } } ]
        volumeMounts: [ { name: conf, mountPath: /conf } ]
        ports:
        - { containerPort: 4317, name: otlp-grpc }
        - { containerPort: 4318, name: otlp-http }
        - { containerPort: 13133, name: health }
        - { containerPort: 8889, name: prom }
        readinessProbe: { httpGet: { path: /, port: 13133 }, initialDelaySeconds: 5 }
        livenessProbe:  { httpGet: { path: /, port: 13133 }, initialDelaySeconds: 10 }
        resources:
          requests: { cpu: '100m', memory: '256Mi' }
          limits:   { cpu: '500m', memory: '1Gi' }
      volumes:
      - name: conf
        configMap: { name: otel-collector-conf }
---
apiVersion: v1
kind: Service
metadata:
  name: otel-collector
  namespace: platform-observability
spec:
  selector: { app: otel-collector }
  ports:
  - { name: otlp-grpc, port: 4317, targetPort: 4317 }
  - { name: otlp-http, port: 4318, targetPort: 4318 }
  - { name: prom, port: 8889, targetPort: 8889 }
'@

Write-File "apps/observability/grafana.yaml" @'
apiVersion: v1
kind: ConfigMap
metadata:
  name: grafana-provisioning-datasources-clickhouse
  namespace: platform-observability
  labels: { grafana_datasource: "1" }
data:
  clickhouse.yaml: |
    apiVersion: 1
    datasources:
    - name: ClickHouse
      type: grafana-clickhouse-datasource
      access: proxy
      editable: true
      isDefault: false
      url: http://clickhouse.platform-clickhouse.svc:8123 
      jsonData: { defaultDatabase: otel }
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: grafana
  namespace: platform-observability
spec:
  replicas: 1
  selector: { matchLabels: { app: grafana } }
  template:
    metadata: { labels: { app: grafana } }
    spec:
      initContainers:
      - name: install-plugins
        image: grafana/grafana:10.4.3
        command: ['/bin/sh', '-c', 'grafana-cli plugins install grafana-clickhouse-datasource || true']
        volumeMounts: [ { name: storage, mountPath: /var/lib/grafana } ]
      containers:
      - name: grafana
        image: grafana/grafana:10.4.3
        ports: [ { containerPort: 3000 } ]
        env:
        - name: GF_SECURITY_ADMIN_USER
          value: admin
        - name: GF_SECURITY_ADMIN_PASSWORD
          value: admin
        volumeMounts:
        - { name: storage, mountPath: /var/lib/grafana }
        - { name: datasources, mountPath: /etc/grafana/provisioning/datasources }
        readinessProbe: { httpGet: { path: /login, port: 3000 }, initialDelaySeconds: 10 }
        livenessProbe:  { httpGet: { path: /login, port: 3000 }, initialDelaySeconds: 20 }
        resources:
          requests: { cpu: '100m', memory: '128Mi' }
          limits:   { cpu: '500m', memory: '512Mi' }
      volumes:
      - name: storage
        emptyDir: {}
      - name: datasources
        configMap: { name: grafana-provisioning-datasources-clickhouse }
---
apiVersion: v1
kind: Service
metadata:
  name: grafana
  namespace: platform-observability
spec:
  selector: { app: grafana }
  ports: [ { port: 3000, targetPort: 3000 } ]
'@

# =========================
# 4) Neo4j
# =========================
Write-Section "Создание манифестов Neo4j"

Ensure-Directory "apps/neo4j"

Write-File "apps/neo4j/secret.yaml" @'
apiVersion: v1
kind: Secret
metadata:
  name: neo4j-auth
  namespace: platform-neo4j
type: Opaque
stringData:
  username: neo4j
  password: testpass
'@

Write-File "apps/neo4j/neo4j.yaml" @'
apiVersion: apps/v1
kind: Deployment
metadata:
  name: neo4j
  namespace: platform-neo4j
spec:
  replicas: 1
  selector: { matchLabels: { app: neo4j } }
  template:
    metadata: { labels: { app: neo4j } }
    spec:
      containers:
      - name: neo4j
        image: neo4j:5.23.0-community
        env:
        - name: NEO4J_AUTH
          value: neo4j/testpass
        - name: NEO4J_server_config_strict__validation_enabled
          value: 'false'
        ports:
        - { containerPort: 7474, name: http }
        - { containerPort: 7687, name: bolt }
        readinessProbe: { httpGet: { path: /, port: 7474 }, initialDelaySeconds: 30 }
        livenessProbe:  { httpGet: { path: /, port: 7474 }, initialDelaySeconds: 60 }
        resources:
          requests: { cpu: '100m', memory: '512Mi' }
          limits:   { cpu: '1000m', memory: '2Gi' }
---
apiVersion: v1
kind: Service
metadata:
  name: neo4j
  namespace: platform-neo4j
spec:
  selector: { app: neo4j }
  ports:
  - { name: http, port: 7474, targetPort: 7474 }
  - { name: bolt, port: 7687, targetPort: 7687 }
'@

# =========================
# 5) Tetragon (eBPF)
# =========================
Write-Section "Создание манифестов Tetragon"

Ensure-Directory "apps/tetragon"
Ensure-Directory "apps/tetragon-policy"

Write-File "apps/tetragon/tetragon-config.yaml" @'
apiVersion: v1
kind: ConfigMap
metadata:
  name: tetragon-config
  namespace: platform-tetragon
data:
  tetragon.yaml: |
    export-filename: /var/run/cilium/tetragon/tetragon.log
    log-level: info
    enable-k8s-api: true
'@

Write-File "apps/tetragon/tetragon.yaml" @'
apiVersion: apps/v1
kind: DaemonSet
metadata:
  name: tetragon
  namespace: platform-tetragon
spec:
  selector: { matchLabels: { app: tetragon } }
  template:
    metadata: { labels: { app: tetragon } }
    spec:
      hostNetwork: true
      hostPID: true
      dnsPolicy: ClusterFirstWithHostNet
      containers:
      - name: tetragon
        image: quay.io/cilium/tetragon:v1.1.0
        args: ['--config-file=/etc/tetragon/tetragon.yaml']
        securityContext: { privileged: true }
        volumeMounts:
        - { name: config, mountPath: /etc/tetragon }
        - { name: data, mountPath: /var/run/cilium }
        - { name: bpf-maps, mountPath: /sys/fs/bpf }
        - { name: debug, mountPath: /sys/kernel/debug }
        resources:
          requests: { cpu: '100m', memory: '128Mi' }
          limits:   { cpu: '500m', memory: '512Mi' }
      volumes:
      - name: config
        configMap: { name: tetragon-config }
      - name: data
        hostPath: { path: /var/run/cilium, type: DirectoryOrCreate }
      - name: bpf-maps
        hostPath: { path: /sys/fs/bpf, type: Directory }
      - name: debug
        hostPath: { path: /sys/kernel/debug, type: Directory }
'@

Write-File "apps/tetragon-policy/tracing-policy.yaml" @'
apiVersion: cilium.io/v1alpha1
kind: TracingPolicy
metadata:
  name: aiops-minimal
spec:
  kprobes:
  - call: "sys_execve"
    syscall: true
    args: [ { index: 1, type: "string" } ]
  - call: "tcp_connect"
    syscall: false
    args: [ { index: 0, type: "sock" } ]
  - call: "security_file_open"
    syscall: false
    args: [ { index: 1, type: "string" } ]
'@

Write-File "apps/tetragon-policy/kustomization.yaml" @'
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
- tracing-policy.yaml
'@

# =========================
# 6) Коррелятор (Go + ClickHouse + Neo4j)
# =========================
Write-Section "Создание сервиса коррелятора"

Ensure-Directory "services/aiops-correlator"
Ensure-Directory "services/aiops-correlator/k8s"

Write-File "services/aiops-correlator/go.mod" @'
module aiops-correlator

go 1.22

require (
  github.com/ClickHouse/clickhouse-go/v2 v2.23.0
  github.com/neo4j/neo4j-go-driver/v5 v5.20.0
  github.com/prometheus/client_golang v1.19.0
)
'@

Write-File "services/aiops-correlator/main.go" @'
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
'@

Write-File "services/aiops-correlator/Dockerfile" @'
FROM golang:1.22-alpine AS builder
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY main.go .
RUN CGO_ENABLED=0 go build -o correlator main.go

FROM scratch
COPY --from=builder /app/correlator /correlator
EXPOSE 8080
ENTRYPOINT ["/correlator"]
'@

Write-File "services/aiops-correlator/k8s/clickhouse-auth.yaml" @'
apiVersion: v1
kind: Secret
metadata:
  name: clickhouse-auth
  namespace: platform-aiops-correlator
type: Opaque
stringData:
  username: default
  password: clickhouse_password
'@

Write-File "services/aiops-correlator/k8s/deployment.yaml" @'
apiVersion: apps/v1
kind: Deployment
metadata:
  name: aiops-correlator
  namespace: platform-aiops-correlator
spec:
  replicas: 1
  selector: { matchLabels: { app: aiops-correlator } }
  template:
    metadata:
      labels: { app: aiops-correlator }
      annotations:
        prometheus.io/scrape: "true"
        prometheus.io/port: "8080"
    spec:
      containers:
      - name: correlator
        image: ghcr.io/placeholder/aiops-correlator:dev
        env:
        - name: CLICKHOUSE_USERNAME
          valueFrom: { secretKeyRef: { name: clickhouse-auth, key: username } }
        - name: CLICKHOUSE_PASSWORD
          valueFrom: { secretKeyRef: { name: clickhouse-auth, key: password } }
        - name: NEO4J_URI
          value: bolt://neo4j.platform-neo4j.svc:7687
        - name: NEO4J_USER
          value: neo4j
        - name: NEO4J_PASS
          value: testpass
        ports:
        - { containerPort: 8080, name: http }
        - { containerPort: 9090, name: metrics }
        resources:
          requests: { cpu: '50m', memory: '128Mi' }
          limits:   { cpu: '200m', memory: '256Mi' }
---
apiVersion: v1
kind: Service
metadata:
  name: aiops-correlator
  namespace: platform-aiops-correlator
spec:
  selector: { app: aiops-correlator }
  ports:
  - { name: http, port: 8080, targetPort: 8080 }
  - { name: metrics, port: 9090, targetPort: 9090 }
'@

# =========================
# 7) Контроллер ремедиации
# =========================
Write-Section "Создание контроллера ремедиации"

Ensure-Directory "services/remediation-controller"
Ensure-Directory "services/remediation-controller/k8s"

Write-File "services/remediation-controller/go.mod" @'
module remediation-controller

go 1.22

require github.com/prometheus/client_golang v1.19.0
'@

Write-File "services/remediation-controller/main.go" @'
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
'@

Write-File "services/remediation-controller/k8s/deployment.yaml" @'
apiVersion: apps/v1
kind: Deployment
metadata:
  name: remediation-controller
  namespace: platform-remediation-controller
spec:
  replicas: 1
  selector: { matchLabels: { app: remediation-controller } }
  template:
    metadata:
      labels: { app: remediation-controller }
      annotations:
        prometheus.io/scrape: "true"
        prometheus.io/port: "8081"
    spec:
      serviceAccountName: platform-admin
      containers:
      - name: controller
        image: ghcr.io/placeholder/remediation-controller:dev
        ports:
        - { containerPort: 8081, name: http }
        - { containerPort: 9091, name: metrics }
        resources:
          requests: { cpu: '50m', memory: '64Mi' }
          limits:   { cpu: '200m', memory: '128Mi' }
---
apiVersion: v1
kind: Service
metadata:
  name: remediation-controller
  namespace: platform-remediation-controller
spec:
  selector: { app: remediation-controller }
  ports:
  - { name: http, port: 8081, targetPort: 8081 }
  - { name: metrics, port: 9091, targetPort: 8081 }
'@

# =========================
# 8) Сервер агента Refact
# =========================
Write-Section "Создание сервера агента Refact"

Ensure-Directory "apps/agent-server"

Write-File "apps/agent-server/agent.yaml" @'
apiVersion: apps/v1
kind: Deployment
metadata:
  name: refact-agent
  namespace: platform-agent-server
spec:
  replicas: 1
  selector:
    matchLabels: { app: refact-agent }
  template:
    metadata:
      labels: { app: refact-agent }
      annotations:
        prometheus.io/scrape: "true"
        prometheus.io/port: "8008"
        prometheus.io/path: "/metrics"
    spec:
      containers:
      - name: agent
        image: ghcr.io/smallcloudai/refact-agent:latest
        ports:
        - { containerPort: 8001, name: lsp }
        - { containerPort: 8008, name: metrics }
        env:
        - name: NEO4J_URI
          value: "bolt://neo4j.platform-neo4j.svc:7687"
        - name: NEO4J_USER
          valueFrom:
            secretKeyRef: { name: neo4j-auth, key: username }
        - name: NEO4J_PASS
          valueFrom:
            secretKeyRef: { name: neo4j-auth, key: password }
        - name: CLICKHOUSE_DSN
          value: "tcp://default:clickhouse_password@clickhouse.platform-clickhouse.svc:9000?database=otel"
        readinessProbe:
          httpGet: { path: /healthz, port: 8001 }
          initialDelaySeconds: 10
          periodSeconds: 5
        livenessProbe:
          httpGet: { path: /healthz, port: 8001 }
          initialDelaySeconds: 30
          periodSeconds: 10
        resources:
          requests: { cpu: '100m', memory: '256Mi' }
          limits:   { cpu: '500m', memory: '1Gi' }
---
apiVersion: v1
kind: Service
metadata:
  name: refact-agent
  namespace: platform-agent-server
  labels: { monitoring: prometheus }
spec:
  selector: { app: refact-agent }
  ports:
  - name: lsp
    port: 8001
    targetPort: 8001
  - name: metrics
    port: 8008
    targetPort: 8008
'@

# =========================
# 9) Сетевые политики (безопасность)
# =========================
Write-Section "Создание сетевых политик"

Write-File "apps/bootstrap/network-policies.yaml" @'
# Изоляция ClickHouse
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: clickhouse-allow-observability
  namespace: platform-clickhouse
spec:
  podSelector: { matchLabels: { app: clickhouse } }
  policyTypes: [Ingress]
  ingress:
  - from:
    - namespaceSelector: { matchLabels: { kubernetes.io/metadata.name: platform-observability } }
    - namespaceSelector: { matchLabels: { kubernetes.io/metadata.name: platform-aiops-correlator } }
    ports:
    - protocol: TCP
      port: 9000
    - protocol: TCP
      port: 8123

# Изоляция Neo4j
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: neo4j-allow-correlator
  namespace: platform-neo4j
spec:
  podSelector: { matchLabels: { app: neo4j } }
  policyTypes: [Ingress]
  ingress:
  - from:
    - namespaceSelector: { matchLabels: { kubernetes.io/metadata.name: platform-aiops-correlator } }
    - namespaceSelector: { matchLabels: { kubernetes.io/metadata.name: platform-agent-server } }
    ports:
    - protocol: TCP
      port: 7687
    - protocol: TCP
      port: 7474

# Изоляция Observability
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: otel-allow-all
  namespace: platform-observability
spec:
  podSelector: { matchLabels: { app: otel-collector } }
  policyTypes: [Ingress]
  ingress:
  - from:
    - namespaceSelector: {}  # Разрешаем все namespaces для intake телеметрии
    ports:
    - protocol: TCP
      port: 4317  # OTLP gRPC
    - protocol: TCP
      port: 4318  # OTLP HTTP
'@

# =========================
# 10) RBAC и ServiceAccounts
# =========================
Write-Section "Создание RBAC манифестов"

Write-File "apps/bootstrap/rbac.yaml" @'
# ServiceAccount для ремедиации
apiVersion: v1
kind: ServiceAccount
metadata:
  name: platform-remediation-sa
  namespace: platform-remediation-controller
---
# Минимальные права для ремедиации
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: platform-remediation-role
rules:
- apiGroups: ["apps"]
  resources: ["deployments", "statefulsets"]
  verbs: ["get", "list", "patch"]
- apiGroups: ["argoproj.io"]
  resources: ["rollouts"]
  verbs: ["get", "list", "patch"]
- apiGroups: [""]
  resources: ["pods", "services", "configmaps"]
  verbs: ["get", "list"]
---
# Binding
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: platform-remediation-binding
subjects:
- kind: ServiceAccount
  name: platform-remediation-sa
  namespace: platform-remediation-controller
roleRef:
  kind: ClusterRole
  name: platform-remediation-role
  apiGroup: rbac.authorization.k8s.io
'@

# =========================
# 11) Автомасштабирование для критичных компонентов
# =========================
Write-Section "Создание HPA для критичных компонентов"

Write-File "apps/observability/hpa.yaml" @'
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: otel-collector-hpa
  namespace: platform-observability
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: otel-collector
  minReplicas: 1
  maxReplicas: 5
  metrics:
  - type: Resource
    resource:
      name: cpu
      target:
        type: Utilization
        averageUtilization: 70
  - type: Resource
    resource:
      name: memory
      target:
        type: Utilization
        averageUtilization: 80
---
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: grafana-hpa
  namespace: platform-observability
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: grafana
  minReplicas: 1
  maxReplicas: 3
  metrics:
  - type: Resource
    resource:
      name: cpu
      target:
        type: Utilization
        averageUtilization: 70
'@

# =========================
# 12) Резервное копирование для ClickHouse
# =========================
Write-Section "Создание резервного копирования для ClickHouse"

Write-File "apps/clickhouse/backup.yaml" @'
apiVersion: batch/v1
kind: CronJob
metadata:
  name: clickhouse-backup
  namespace: platform-clickhouse
spec:
  schedule: "0 2 * * *"  # Ежедневно в 2 часа ночи
  successfulJobsHistoryLimit: 3
  failedJobsHistoryLimit: 1
  jobTemplate:
    spec:
      template:
        spec:
          containers:
          - name: clickhouse-backup
            image: clickhouse/clickhouse-server:24.3
            command:
            - /bin/bash
            - -c
            - |
              BACKUP_FILE="/backup/clickhouse-$(date +%Y%m%d-%H%M%S).sql.gz"
              echo "Starting backup to $BACKUP_FILE"
              clickhouse-client --host 127.0.0.1 --user default --password clickhouse_password --query "BACKUP DATABASE otel TO File('$BACKUP_FILE', 'gzip')"
              echo "Backup completed: $BACKUP_FILE"
            env:
            - name: CLICKHOUSE_PASSWORD
              valueFrom: { secretKeyRef: { name: clickhouse-auth, key: password } }
            volumeMounts:
            - { name: backup-storage, mountPath: /backup }
          volumes:
          - name: backup-storage
            persistentVolumeClaim:
              claimName: clickhouse-backup-pvc
          restartPolicy: OnFailure
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: clickhouse-backup-pvc
  namespace: platform-clickhouse
spec:
  accessModes: [ReadWriteOnce]
  resources: { requests: { storage: 50Gi } }
'@

# =========================
# 13) Endpoints RCA для Refact Agent
# =========================
Write-Section "Создание endpoints RCA в Refact Agent"

Ensure-Directory "refact-agent/engine/src/http/routers/v1/aiops"

Write-File "refact-agent/engine/src/http/routers/v1/aiops/mod.rs" @'
pub mod rca;
'@

Write-File "refact-agent/engine/src/http/routers/v1/aiops/rca.rs" @'
use axum::{routing::get, Json, Router};
use serde::Serialize;

#[derive(Serialize)]
pub struct RcaResponse {
  pub incident_id: String,
  pub path: Vec<String>,
  pub confidence: f32,
}

pub fn router() -> Router {
  Router::new().route("/api/incidents/:id/rca", get(get_rca))
}

async fn get_rca(axum::extract::Path(id): axum::extract::Path<String>) -> Json<RcaResponse> {
  Json(RcaResponse {
    incident_id: id,
    path: vec!["frontend".into(),"api".into(),"db".into()],
    confidence: 0.7,
  })
}
'@

# =========================
# 14) UI заглушки (Next.js + FastAPI)
# =========================
Write-Section "Создание UI заглушек"

Ensure-Directory "apps/webui/backend"
Ensure-Directory "apps/webui/frontend"

Write-File "apps/webui/backend/main.py" @'
from fastapi import FastAPI
from typing import List, Dict

app = FastAPI()

@app.get("/api/incidents")
def list_incidents() -> List[Dict]:
  return [
    {"id": "inc-123", "title": "Высокая задержка на /api/users", "status": "investigating", "mttr_seconds": 420, "root_cause": "db_pool_exhaustion"},
    {"id": "inc-456", "title": "Сбой в цикле перезапуска в checkout-service", "status": "resolved", "mttr_seconds": 180, "root_cause": "oom_killed"},
  ]

@app.post("/api/incidents/{id}/remediate")
def remediate(id: str):
  return {"status": "accepted", "remediation_id": f"rem-{id}"}

@app.get("/api/rca/{id}")
def get_rca(id: str):
  return {
    "incident_id": id,
    "graph": {
      "nodes": [
        {"id": "frontend", "type": "service", "metric": "p95_latency=1.2s"},
        {"id": "api", "type": "service", "metric": "error_rate=15%"},
        {"id": "db", "type": "database", "metric": "connection_pool_exhausted"}
      ],
      "edges": [
        {"from": "frontend", "to": "api", "reason": "timeout"},
        {"from": "api", "to": "db", "reason": "connection_failure"}
      ],
      "confidence": 0.85
    }
  }

@app.get("/healthz")
def healthz():
  return {"status": "ok"}
'@

Write-File "apps/webui/backend/Dockerfile" @'
FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt
COPY main.py .
EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
'@

Write-File "apps/webui/backend/requirements.txt" @'
fastapi==0.110.0
uvicorn[standard]==0.29.0
pydantic==2.6.4
'@

Write-File "apps/webui/frontend/package.json" @'
{
  "name": "aiops-webui",
  "version": "0.1.0",
  "private": true,
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "start": "next start"
  },
  "dependencies": {
    "next": "^14.1.0",
    "react": "^18.2.0",
    "react-dom": "^18.2.0",
    "axios": "^1.6.0",
    "recharts": "^2.12.0",
    "typescript": "^5.3.0"
  }
}
'@

Write-File "apps/webui/frontend/pages/index.tsx" @'
import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts';

export default function Home() {
  const [incidents, setIncidents] = useState([]);
  const [mttrData, setMttrData] = useState([]);

  useEffect(() => {
    axios.get('/api/incidents').then(res => setIncidents(res.data));
    // Mock MTTR trend
    setMttrData([
      { date: '2024-01-01', mttr: 900 },
      { date: '2024-01-02', mttr: 420 },
      { date: '2024-01-03', mttr: 180 },
    ]);
  }, []);

  return (
    <div style={{ padding: '2rem' }}>
      <h1>AIOps Platform</h1>
      <h2>Временная шкала инцидентов</h2>
      <LineChart width={800} height={300} data={mttrData}>
        <CartesianGrid strokeDasharray="3 3" />
        <XAxis dataKey="date" />
        <YAxis />
        <Tooltip />
        <Legend />
        <Line type="monotone" dataKey="mttr" stroke="#8884d8" name="MTTR (секунды)" />
      </LineChart>

      <h2>Инциденты</h2>
      <ul>
        {incidents.map((inc: any) => (
          <li key={inc.id}>
            <strong>{inc.title}</strong> - MTTR: {inc.mttr_seconds}s
            <br/>Статус: {inc.status}
            <br/>Коренная причина: {inc.root_cause}
          </li>
        ))}
      </ul>
    </div>
  );
}
'@

Write-File "apps/webui/frontend/Dockerfile" @'
FROM node:20-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/.next .next
COPY --from=builder /app/public public
COPY --from=builder /app/node_modules node_modules
COPY --from=builder /app/package.json package.json
EXPOSE 3000
CMD ["npm", "start"]
'@

# =========================
# 15) Примеры плейбуков и Rollouts
# =========================
Write-Section "Создание примеров плейбуков и Rollouts"

Ensure-Directory "ops/playbooks"
Ensure-Directory "ops/rollouts"

Write-File "ops/playbooks/default.yaml" @'
apiVersion: aiops.refact.ai/v1
kind: Playbook
metadata:
  name: restart-deployment
spec:
  triggers:
    - metric: kube_pod_container_restarts_total
      operator: ">"
      value: 3
  actions:
    - type: kubectl
      command: "rollout restart deployment/{{.Deployment}} -n {{.Namespace}}"
  success_criteria:
    - metric: kube_pod_status_ready
      operator: "=="
      value: 1
---
apiVersion: aiops.refact.ai/v1
kind: Playbook
metadata:
  name: scale-on-high-cpu
spec:
  triggers:
    - metric: cpu_usage_percent
      operator: ">"
      value: 80
  actions:
    - type: kubectl
      command: "scale deployment/{{.Deployment}} --replicas={{.Replicas}} -n {{.Namespace}}"
  parameters:
    - name: Replicas
      default: "5"
'@

Write-File "ops/rollouts/canary-demo.yaml" @'
apiVersion: argoproj.io/v1alpha1
kind: Rollout
metadata:
  name: demo-api
  namespace: platform-rollouts
spec:
  replicas: 4
  strategy:
    canary:
      steps:
      - setWeight: 10
      - pause: { duration: 60 }
      - setWeight: 25
      - pause: { duration: 60 }
      - setWeight: 50
      - pause: { duration: 60 }
      analysis:
        templates:
        - templateName: success-rate
        args:
        - name: service
          value: demo-api
  selector: { matchLabels: { app: demo-api } }
  template:
    metadata: { labels: { app: demo-api } }
    spec:
      containers:
      - name: api
        image: ghcr.io/your-org/demo-api:latest
        ports: [ { containerPort: 8080 } ]
---
apiVersion: argoproj.io/v1alpha1
kind: AnalysisTemplate
metadata:
  name: success-rate
  namespace: platform-rollouts
spec:
  args:
  - name: service
  metrics:
  - name: success-rate
    interval: 1m
    successCondition: result[0] > 0.95
    provider:
      prometheus:
        address: http://prometheus.platform-observability.svc:9090
        query: |
          sum(rate(http_requests_total{service="{{args.service}}",status=~"2.."}[5m])) /
          sum(rate(http_requests_total{service="{{args.service}}"}[5m]))
'@

# =========================
# 16) Скрипт установки (hack/install.ps1)
# =========================
Write-Section "Создание скрипта установки"

Ensure-Directory "hack"

Write-File "hack/install.ps1" @'
param(
  [ValidateSet("demo","prod")][string]$Mode = "demo",
  [string]$Domain = "aiops.local",
  [string]$RepoURL = "https://github.com/YOUR_ORG/refact",
  [string]$AdminEmail = "admin@aiops.local"
)

# Очищаем отступы в параметрах
$RepoURL = $RepoURL.Trim()
$Domain = $Domain.Trim()

$ErrorActionPreference = "Stop"
$InformationPreference = "Continue"

# =========================
# Вспомогательные функции
# =========================
function Write-Section([string]$msg) {
    Write-Host "`n=== $msg ===" -ForegroundColor Cyan
}

function Require-Cmd([string]$name) {
  if (-not (Get-Command $name -ErrorAction SilentlyContinue)) {
    Write-Host "[ОШИБКА] Требуемая команда '$name' не найдена в PATH" -ForegroundColor Red
    throw "Отсутствует зависимость: $name"
  }
}

function Test-CRD([string]$Name) {
    kubectl get crd $Name 2>$null | Out-Null
    return $LASTEXITCODE -eq 0
}

function Wait-For-Deployment([string]$ns, [string]$name, [int]$timeoutSec = 300) {
    Write-Host "Ожидание $ns/$name..." -ForegroundColor Gray
    kubectl rollout status -n $ns deploy/$name --timeout=${timeoutSec}s
}

function Wait-For-CRD([string]$crdName, [int]$timeoutSec = 120) {
    Write-Host "Ожидание CRD $crdName..." -ForegroundColor Gray
    $elapsed = 0
    while (-not (Test-CRD $crdName) -and $elapsed -lt $timeoutSec) {
        Start-Sleep 5; $elapsed += 5
    }
    if (-not (Test-CRD $crdName)) {
        throw "CRD $crdName не готов через $timeoutSec секунд"
    }
}

# =========================
# 0) Предварительные проверки
# =========================
Write-Section "Предварительные системные проверки"

Require-Cmd "kubectl"
Require-Cmd "docker"
if ($Mode -eq "demo") {
  Require-Cmd "kind"
}

# Проверка памяти (минимум 8 ГБ)
$totalMemory = [math]::Round((Get-CimInstance -ClassName Win32_ComputerSystem).TotalPhysicalMemory / 1GB)
Write-Host "Системная память: ${totalMemory}ГБ" -ForegroundColor Gray
if ($totalMemory -lt 8) {
    Write-Warning "Система имеет менее 8 ГБ ОЗУ. Производительность может быть снижена."
}

# =========================
# 1) Создание кластера kind при необходимости
# =========================
if ($Mode -eq "demo") {
  $ctx = kubectl config current-context 2>$null
  if ($ctx -ne "kind-aiops-platform") {
    Write-Section "Создание кластера kind"
    kind create cluster --name aiops-platform --wait 120s
  }
}

# =========================
# 2) Создание пространств имен платформы
# =========================
Write-Section "Создание пространств имен"

@(
  "platform-clickhouse","platform-observability","platform-neo4j",
  "platform-tetragon","platform-aiops-correlator","platform-remediation-controller",
  "platform-agent-server","platform-webui-backend","platform-webui-frontend",
  "argo-rollouts","cert-manager","ingress-nginx"
) | ForEach-Object {
  kubectl create namespace $_ --dry-run=client -o yaml | kubectl apply -f -
}

# =========================
# 3) Установка Argo CD
# =========================
Write-Section "Установка Argo CD"
kubectl create namespace argocd --dry-run=client -o yaml | kubectl apply -f -
kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml 

Wait-For-Deployment -ns argocd -name argocd-server
Wait-For-Deployment -ns argocd -name argocd-application-controller
Wait-For-Deployment -ns argocd -name argocd-applicationset-controller

# =========================
# 4) Установка NGINX Ingress Controller (только для prod)
# =========================
if ($Mode -eq "prod") {
  Write-Section "Установка NGINX Ingress Controller"
  kubectl apply -f https://raw.githubusercontent.com/kubernetes/ingress-nginx/controller-v1.10.0/deploy/static/provider/cloud/deploy.yaml 
  Wait-For-Deployment -ns ingress-nginx -name ingress-nginx-controller

  # Установка cert-manager
  Write-Section "Установка cert-manager"
  kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.13.0/cert-manager.yaml 
  
  Wait-For-Deployment -ns cert-manager -name cert-manager
  Wait-For-Deployment -ns cert-manager -name cert-manager-webhook
  
  # Создание ClusterIssuer
  kubectl apply -f - <<EOF
apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata:
  name: letsencrypt-prod
spec:
  acme:
    server: https://acme-v02.api.letsencrypt.org/directory 
    email: $AdminEmail
    privateKeySecretRef:
      name: letsencrypt-prod
    solvers:
    - http01:
        ingress:
          class: nginx
EOF
}

# =========================
# 5) Проверка и установка CRD
# =========================
Write-Section "Проверка CRD"

$requiredCRDs = @(
    "rollouts.argoproj.io",
    "applications.argoproj.io",
    "applicationsets.argoproj.io"
)

foreach ($crd in $requiredCRDs) {
    if (-not (Test-CRD $crd)) {
        Write-Host "CRD $crd не найден, установка Argo Rollouts..." -ForegroundColor Yellow
        kubectl apply -n argo-rollouts -f https://github.com/argoproj/argo-rollouts/releases/latest/download/install.yaml 
        Wait-For-CRD $crd
        break
    }
}

# Tetragon CRD
if (-not (Test-CRD "tracingpolicies.cilium.io")) {
    Write-Host "CRD TracingPolicy не найден, Tetragon может быть не полностью установлен" -ForegroundColor Yellow
}

# ServiceMonitor CRD (для Prometheus)
if (-not (Test-CRD "servicemonitors.monitoring.coreos.com")) {
    Write-Host "CRD ServiceMonitor не найден, Prometheus Operator должен быть установлен" -ForegroundColor Yellow
}

# =========================
# 6) Применение bootstrap ApplicationSet
# =========================
Write-Section "Применение bootstrap"

# Замена URL репозитория и применение
(Get-Content apps/bootstrap/applicationset.yaml) -replace 'REPO_URL_PLACEHOLDER', $RepoURL | kubectl apply -f -

# Применение политик сети и RBAC
kubectl apply -f apps/bootstrap/network-policies.yaml
kubectl apply -f apps/bootstrap/rbac.yaml

# =========================
# 7) Ожидание готовности всех приложений
# =========================
Write-Section "Ожидание готовности платформы"
$timeout = 600
$elapsed = 0
do {
    Start-Sleep 10; $elapsed += 10
    $apps = kubectl get app -n argocd -o json 2>$null | ConvertFrom-Json
    if (-not $apps.items) { continue }
    $synced = ($apps.items.status.sync.status | Where-Object { $_ -eq "Synced" }).Count
    $healthy = ($apps.items.status.health.status | Where-Object { $_ -eq "Healthy" }).Count
    $total = $apps.items.Count
    Write-Host "Прогресс: ${synced}/${total} синхронизировано, ${healthy}/${total} работоспособно ($elapsed с)" -ForegroundColor Gray
    if (($synced -eq $total) -and ($healthy -eq $total)) { break }
} while ($elapsed -lt $timeout)

if ($elapsed -ge $timeout) {
    Write-Error "Тайм-аут ожидания готовности приложений"
    kubectl get app -n argocd
    exit 1
}

# =========================
# 8) Создание Ingress для prod
# =========================
if ($Mode -eq "prod") {
    Write-Section "Создание Ingress с TLS"
    
    # Patch сервиса Grafana для Ingress
    kubectl patch svc grafana -n platform-observability -p '{"spec":{"type":"ClusterIP"}}'
    
    kubectl apply -f - <<EOF
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: platform-ingress-tls
  namespace: platform-observability
  annotations:
    cert-manager.io/cluster-issuer: "letsencrypt-prod"
    nginx.ingress.kubernetes.io/rewrite-target: /
spec:
  tls:
  - hosts:
    - grafana.$Domain
    - neo4j.$Domain
    secretName: platform-tls
  rules:
  - host: grafana.$Domain
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: grafana
            port:
              number: 3000
  - host: neo4j.$Domain
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: neo4j
            port:
              number: 7474
EOF
}

# =========================
# 9) Финальный статус
# =========================
Write-Section "Платформа готова!"

Write-Host "✅ Все приложения синхронизированы и работоспособны" -ForegroundColor Green
Write-Host ""
Write-Host "Доступ к вашей платформе:" -ForegroundColor Yellow

if ($Mode -eq "demo") {
    Write-Host "Grafana:    kubectl port-forward -n platform-observability svc/grafana 3000:3000"
    Write-Host "Neo4j:      kubectl port-forward -n platform-neo4j svc/neo4j 7474:7474"
    Write-Host "Argo CD:    kubectl port-forward -n argocd svc/argocd-server 8080:443"
    Write-Host "Prometheus: kubectl port-forward -n platform-observability svc/prometheus 9090:9090"
    Write-Host ""
    Write-Host "Учетные данные:"
    Write-Host "  Grafana:  admin/admin (ИЗМЕНИТЕ!)"
    Write-Host "  Argo CD:  admin / $(kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath="{.data.password}" | base64 -d)"
} else {
    Write-Host "Grafana:    https://grafana.$Domain"
    Write-Host "Neo4j:      https://neo4j.$Domain"
    Write-Host "Argo CD:    https://argocd.$Domain (если вы его раскрываете)"
    Write-Host ""
    Write-Host "TLS сертификаты будут готовы примерно через 2 минуты. Проверьте: kubectl get cert -A"
}

Write-Host ""
Write-Host "Следующие шаги:" -ForegroundColor Green
Write-Host "1. Соберите и отправьте образ коррелятора:"
Write-Host "   docker build -t ghcr.io/YOUR_ORG/aiops-correlator:dev services/aiops-correlator/"
Write-Host "   docker push ghcr.io/YOUR_ORG/aiops-correlator:dev"
Write-Host ""
Write-Host "2. Соберите и отправьте контроллер ремедиации:"
Write-Host "   docker build -t ghcr.io/YOUR_ORG/remediation-controller:dev services/remediation-controller/"
Write-Host "   docker push ghcr.io/YOUR_ORG/remediation-controller:dev"
Write-Host ""
Write-Host "3. Замените 'ghcr.io/placeholder/*' в файлах развертывания на ваш реестр"
Write-Host ""
Write-Host "4. Для production: Используйте SealedSecrets вместо обычных секретов"
Write-Host "   kubectl apply -f https://github.com/bitnami-labs/sealed-secrets/releases/download/v0.24.0/controller.yaml "
'@

# =========================
# 17) Примеры значений для кастомизации
# =========================
Write-Section "Создание примеров значений"

Write-File "hack/values-demo.yaml" @'
domain: aiops.local
mode: demo
tls: false

clickhouse:
  storage: 20Gi
  password: clickhouse_password

neo4j:
  password: testpass

grafana:
  adminUser: admin
  adminPassword: admin

remediation:
  enabled: true
  guardrails: true
  networkPolicies: false
  podSecurityStandards: baseline
'@

Write-File "hack/values-prod.yaml" @'
domain: aiops.yourcompany.com
mode: prod
tls: true
acmeEmail: admin@yourcompany.com

clickhouse:
  storage: 500Gi
  resources:
    requests: { cpu: 1, memory: 4Gi }
    limits:   { cpu: 4, memory: 16Gi }

neo4j:
  password: "<sealed-secret>"

grafana:
  adminUser: admin
  adminPassword: "<sealed-secret>"
  persistence:
    enabled: true
    size: 10Gi

remediation:
  enabled: true
  guardrails: true
  networkPolicies: true
  podSecurityStandards: restricted

backup:
  enabled: true
  schedule: "0 3 * * *"  # 3 AM daily
  retentionDays: 30

autoscaling:
  enabled: true
  minReplicas: 2
  maxReplicas: 10

ingress:
  class: nginx
  annotations:
    nginx.ingress.kubernetes.io/rate-limit: "100"
    nginx.ingress.kubernetes.io/rate-limit-window: "1m"
'@

# =========================
# ЗАВЕРШЕНИЕ
# =========================
Write-Section "Структура платформы успешно создана!"

Write-Host @"
✅ Все файлы и директории платформы успешно созданы!

Следующие шаги:
  cd refact
  pwsh -File hack/install.ps1 -Mode demo -Domain aiops.local

Для production окружения используйте:
  pwsh -File hack/install.ps1 -Mode prod -Domain aiops.yourcompany.com
"@