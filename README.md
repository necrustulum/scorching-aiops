<a name="readme-top"></a>

<div align="center">
  <img src="apps/webui/frontend/app/favicon.svg" alt="AIOps favicon" width="200" style="display: block; margin: 0 auto 0 0;">
  <h1 align="center" style="margin-top: 0;">Refact AIOps Platform</h1>
  <p align="center">
    Autonomous AIOps platform on top of Refact Agent, eBPF, OpenTelemetry, Neo4j and GitOps.
  </p>
</div>

---

## Overview

Refact AIOps Platform is a self‑hosted AIOps stack built around Refact Agent and Kubernetes, designed to demonstrate autonomous incident detection, root cause analysis (RCA) and remediation for a microservice cluster.  
The platform correlates low‑level eBPF telemetry with OpenTelemetry metrics and traces, stores causality in Neo4j, and drives automatic or semi‑automatic remediation workflows via Kubernetes, Argo Rollouts and GitOps. 

The stack is optimized for local development on Linux or WSL2 using kind, Strimzi Kafka Operator, ClickHouse, a Next.js + FastAPI Web UI, and a LangGraph‑based AIOps orchestrator service. 

> Scope: this repository targets a single kind cluster and a fixed demo workload. It is not a drop‑in replacement for commercial AIOps products but a research‑grade, end‑to‑end prototype.

---

## Core Features

- **GitOps‑first bootstrap**  
  Argo CD + ApplicationSet bootstrap all namespaces, observability components, AIOps services, policies and demo workloads from this repository (see `platform/` and `apps/`). 

- **Multi‑signal observability (eBPF + OTel)**  
  Tetragon and OpenTelemetry Collector ship eBPF‑based events and application metrics into Kafka and ClickHouse, following ClickHouse observability schema recommendations. 

- **Graph‑based RCA in Neo4j**  
  The `aiops-correlator` service (Go) ingests eBPF/OTel signals and builds a causal dependency graph in Neo4j, modeling incidents and RCA findings as nodes and relationships. 

- **Dynamic alert noise reduction**  
  An `alert-suppression-service` uses historical alert frequencies in ClickHouse (`otel.alerts_history`) to compute dynamic suppression policies and reduce alert fatigue. 

- **Continuous model maintenance for anomaly detection**  
  A `model-maintenance-service` monitors drift for time‑series metrics in ClickHouse and automatically recalibrates anomaly thresholds into `otel.model_thresholds`. 

- **Autonomous remediation with guardrails**  
  The `remediation-controller` (Go) executes SOP playbooks (scale/restart/rollback, Argo Rollouts canary flows) using Kubernetes and Argo APIs, with HPA integration and RBAC guardrails. 

- **Agentic orchestrator on LangGraph**  
  The `aiops-orchestrator` service runs a LangGraph workflow (Observe → Analyze → Plan → Apply → Verify) that calls Neo4j RCA, K8sGPT for diagnosis, and a LangChain plan generator for DevInfra changes; headless mode can auto‑run on critical incidents. 

- **Full observability stack**  
  ClickHouse, Prometheus, OpenTelemetry Collector, Grafana and custom dashboards provide metrics, traces and AIOps KPIs (MTTR, RCA accuracy, autonomous remediation rate, alert noise reduction). 

- **Web UI (Next.js + FastAPI)**  
  `apps/webui` exposes incidents, RCA graphs, evaluation metrics and DevInfra actions via a glass‑style React UI backed by a FastAPI API (`apps/webui/backend/api.py`). 

- **Refact Agent / MCP integration**  
  MCP servers under `apps/agent` and `mcp/server` expose AIOps tools (list incidents, fetch RCA, trigger remediation, inspect logs) directly to Refact Agent, enabling LLM‑driven DevOps workflows. 

---

## Architecture

At a high level, the platform consists of the following building blocks:

- **GitOps and platform bootstrap**  
  - `platform/bootstrap/` — Argo CD ApplicationSet, namespaces, root app, production secrets and values.  
  - `platform/argocd/` — Argo CD installation and configuration. 

- **Telemetry ingestion and storage**  
  - `apps/kafka/` — Strimzi Kafka Operator and Kafka cluster in KRaft mode (topics `ebpf-events`, `otel-spans`).  
  - `apps/opentelemetry-collector/` and `apps/observability/` — OpenTelemetry Collector, Vector shipper for Tetragon, Prometheus and Grafana.  
  - `apps/clickhouse/` and `k8s/prod/clickhouse.yaml` — ClickHouse StatefulSet and schema (`otel.metrics`, `otel.incidents`, `otel.alerts_history`, `otel.model_thresholds`). 

- **RCA and AIOps engine**  
  - `services/aiops-correlator/` — correlates eBPF/OTel into Neo4j RCA graph and writes incidents to ClickHouse.  
  - `apps/neo4j/` and `k8s/prod/neo4j.yaml` — Neo4j graph database.  
  - `infra/aiops-rules/rca_heuristics.yaml` — declarative RCA heuristics and playbook mapping. 

- **Remediation and SOP playbooks**  
  - `services/remediation-controller/` — Go controller for Kubernetes remediation actions and Argo Rollouts integration.  
  - `ops/playbooks/` and `ops/sop/` — YAML SOP playbooks and response plans (restart, scale, rollback).  
  - `ops/remediation-controller.yaml` and `platform/rbac/remediation-rbac.yaml` — deployment and RBAC guardrails. 

- **Advanced AIOps services**  
  - `services/aiops-orchestrator/` — LangGraph‑based orchestrator and headless incident loop.  
  - `services/alert-suppression-service/` — dynamic suppression of noisy alerts.  
  - `services/model-maintenance-service/` — drift detection and threshold maintenance.  
  - `apps/ebpf-metrics-bridge/` — bridge for eBPF metrics shipping into the observability stack. 

- **Web UI and APIs**  
  - `apps/webui/backend/` — FastAPI backend for incidents, metrics, RCA, evaluation, ITSM tickets and DevInfra proxy.  
  - `apps/webui/frontend/` — Next.js app with app router, glass‑style layout and unified favicon/branding.  
  - `infra/api/aiops-schema.json` — JSON schema for AIOps incidents and evaluation payloads. 

- **Agent / MCP**  
  - `apps/agent/` — Refact Agent MCP configuration.  
  - `mcp/server/` — Python MCP server with DevInfra and AIOps tools. 

---

## Repository Layout

The repository is structured to separate services, platform manifests, and documentation:

```
.
├── apps/                      # Kubernetes apps (ClickHouse, Kafka, Neo4j, observability, webui, agent, etc.)
├── services/                  # Core AIOps services (correlator, remediation, orchestrator, bridges, ML, etc.)
├── platform/                  # Argo CD, bootstrap, RBAC, security, monitoring
├── infra/                     # AIOps rules, API schemas, ClickHouse SQL for evaluation
├── mcp/                       # MCP server tools for Refact Agent
├── ops/                       # SOP playbooks, remediation flows, Argo Rollouts examples
├── hack/                      # install scripts and values (demo/prod)
├── k8s/                       # Additional k8s manifests (prod ClickHouse/Kafka/Neo4j, Argo Rollouts demo)
├── docs/                      # Static documentation site (Astro)
├── install.sh / install.ps1   # End‑to‑end installers (Linux/WSL2 + Windows wrapper)
├── README-platform.md         # Short Russian‑language platform overview
└── README.md                  # This file
```

This layout follows common best practices for multi‑service, GitOps‑managed AIOps platforms. 

---

## Quick Start (Linux / WSL2)

### Prerequisites

- Linux or WSL2 environment with Docker available to the shell that runs `install.sh`.  
- At least 10 GB of free disk space and network access to pull container images.  
- Optional: PowerShell on Windows for `hack/install.ps1`. 

The installer will check for and, if needed, install:

- kind, kubectl, helm  
- Go toolchain (1.23.x)  
- Node.js LTS (for Next.js frontend)

### Installation

```
# In your Linux/WSL shell
git clone <your-gitverse-or-gitflic-repo-url> refact-agent
cd refact-agent

chmod +x install.sh
./install.sh
```

The script will:

- create a kind cluster named `aiops-platform`;  
- install Nginx Ingress Controller, metrics‑server, Strimzi Kafka Operator and Kafka;  
- build and load Docker images for all AIOps services into kind;  
- install Argo CD and Argo Rollouts;  
- deploy OpenTelemetry, ClickHouse, Neo4j, Grafana, AIOps services and Web UI via Argo CD;  
- create HPAs and apply platform policies (RBAC, NetworkPolicies). 

Initial bootstrap and Argo CD reconciliation usually take 10–15 minutes.

---

## Accessing the Platform

Port‑forward examples for local development (ports are indicative; check `install.sh` output):

```
# Argo CD UI
kubectl port-forward -n argocd svc/argocd-server 8080:443

# Web UI (Next.js)
kubectl port-forward -n platform-webui svc/webui-frontend 3000:3000

# Web UI backend (FastAPI API)
kubectl port-forward -n platform-webui svc/webui-backend 8000:8000

# Grafana
kubectl port-forward -n platform-observability svc/grafana 3001:80

# Refact Agent Web UI (if deployed)
kubectl port-forward -n platform-agent-server svc/refact-agent 8008:8008
```

The exact commands and URLs are printed at the end of `install.sh` so they stay in sync with future changes. 

---

## Using the Web UI

The AIOps Web UI (`apps/webui`) provides:

- Incident list with severity, confidence, status, and tenant.  
- RCA graph viewer driven by Neo4j data (services, dependencies, RCA findings, eBPF events).  
- Metrics and evaluation views: MTTR, RCA accuracy, share of autonomous remediations, alert noise reduction, model drift.  
- Links to underlying Grafana dashboards and Argo CD applications for drill‑down. 

Branding (favicon, logo, styles) is defined once in `apps/webui/frontend/public/` and reused across the Web UI to keep a consistent look.

---

## Agent / MCP Integration

The repository ships ready‑to‑use MCP configurations so that Refact Agent can drive AIOps workflows:

- `apps/agent/refact-agent-mcp.yaml` — MCP client configuration for Refact Agent.  
- `mcp/server/devinfra_tools.py` — AIOps tools for listing incidents, inspecting RCA, running DevInfra plans and triggering remediation. 

To connect Refact Agent to this platform, point it at the MCP server service in the cluster and use the provided configuration file as a starting point.

---

## Contributing

Contributions are welcome — from bug fixes and docs to new RCA rules, playbooks, ML detectors or UI improvements. 

- Use issues and merge/ pull requests on your primary hosting (Gitverse, Gitflic, GitHub mirror) to propose changes.  
- See `CONTRIBUTING.md` for detailed guidelines on environment setup, coding style, testing and Git workflow.  
- Please keep documentation in English and Russian up to date so that the platform remains accessible to a wider audience.

---

## License

This repository is intended to be open‑source.  
Specify your actual license (for example, Apache 2.0 or MIT) in this section and ensure there is a matching `LICENSE` file at the root, along with `NOTICE` and `THIRD_PARTY_NOTICES.md`. 

---

## README (русская версия)

### Обзор

Refact AIOps Platform — это само‑хостимая AIOps‑платформа на базе Refact Agent для демонстрации автономного управления инцидентами и инфраструктурой Kubernetes‑кластера.  
Платформа собирает телеметрию (eBPF, OpenTelemetry), строит причинно‑следственный граф в Neo4j, оценивает инциденты по метрикам в ClickHouse и запускает сценарии авто‑ремедиации через Kubernetes и Argo Rollouts. 

### Основные возможности

- GitOps‑развёртывание всех компонентов через Argo CD + ApplicationSet.  
- Сбор телеметрии: Tetragon (eBPF), OpenTelemetry Collector, Vector, Kafka, ClickHouse, Prometheus, Grafana.  
- RCA‑движок `aiops-correlator` с Neo4j‑графом и декларативными эвристиками (`infra/aiops-rules`).  
- Динамическое подавление шума алертов и обслуживание моделей аномалий (alert suppression + model maintenance).  
- Автоматическая ремедиация через `remediation-controller` и SOP‑playbooks (`ops/playbooks`, `ops/sop`).  
- Оркестратор `aiops-orchestrator` на базе LangGraph (Observe → Analyze → Plan → Apply → Verify) с headless‑режимом.  
- Веб‑панель (Next.js + FastAPI) и интеграция с Refact Agent через MCP. 

### Быстрый старт

- Требуется Linux или WSL2 с Docker и доступом в интернет для загрузки образов.  
- Клонируйте репозиторий и выполните:

```
git clone <your-gitverse-or-gitflic-repo-url> refact-agent
cd refact-agent
chmod +x install.sh
./install.sh
```

- Через 10–15 минут проверяйте состояние через `kubectl get pods -A` и открывайте Web UI/Grafana/Argo CD по порт‑форвардам.

Подробнее о архитектуре и ограничениях см. в этом README и `README-platform.md`. 

---

<p align="right">(<a href="#readme-top">back to top</a>)</p>