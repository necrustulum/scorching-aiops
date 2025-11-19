<a name="readme-top"></a>

<div align="center">
  <!-- Локальный favicon из фронтенда (Next.js) -->
  <img src="apps/webui/frontend/public/favicon.ico" alt="AIOps favicon" width="96">
  <h1 align="center">Refact AIOps Platform</h1>
  <p align="center">
    Autonomous incident response platform on top of Refact Agent, eBPF, OpenTelemetry, Neo4j and GitOps.
  </p>
</div>

---

## Overview

Refact AIOps Platform is an experimental, self‑hosted AIOps stack built around Refact Agent, designed to demonstrate autonomous incident detection, root cause analysis (RCA) and remediation in a Kubernetes environment.  
It correlates low‑level eBPF signals with OpenTelemetry traces and service metrics, stores them in Neo4j, and drives automatic or semi‑automatic remediation workflows through Kubernetes and Argo Rollouts.   

The repository is optimized for local development on Linux or WSL2, using kind, Strimzi Kafka Operator, and a Next.js + FastAPI web UI.   

---

## Core Features

- Distributed ingestion via Kafka: eBPF events and OpenTelemetry spans are ingested through Kafka topics `ebpf-events` and `otel-spans` for scalable processing.   
- Graph‑based RCA in Neo4j: eBPF and OTel data are correlated into a causal graph stored in Neo4j, with RCA findings modeled as nodes and relationships.   
- ML‑based anomaly detection: a Python microservice (FastAPI + scikit‑learn) runs Isolation Forest on service metrics and creates high‑confidence anomaly incidents.   
- Autonomous remediation: a Go remediation controller executes playbooks (including Argo Rollouts canary updates) and can open GitLab issues as ITSM integration.   
- GitOps bootstrap: Argo CD with ApplicationSet is used to bootstrap namespaces, observability, AIOps services and policies from this Git repository.   
- Full observability stack: OpenTelemetry Collector, ClickHouse, Prometheus and Grafana provide metrics, logs and traces for the platform itself.   
- Web UI: Next.js frontend + FastAPI backend expose incidents, RCA graphs and platform metrics, using the same favicon and visual identity across services.   
- MCP / Refact integration: a Refact MCP server exposes AIOps tools (get incidents, inspect RCA, trigger remediation) to AI agents.   

---

## Architecture

At a high level, the platform consists of the following building blocks:   

- GitOps: Argo CD + ApplicationSet manage deployment of all namespaces and services.  
- Ingestion: Strimzi Kafka Operator, Kafka cluster in KRaft mode, topics `ebpf-events` and `otel-spans`.  
- Telemetry and storage: OpenTelemetry Collector, ClickHouse for time‑series, Prometheus + node‑level metrics.  
- RCA engine: `aiops-correlator` (Go) reads from Neo4j, ingests eBPF/OTel via HTTP and Kafka, runs heuristic RCA and ML anomaly integration.  
- Observability UI: Grafana dashboards for platform metrics.  
- AIOps Web UI: `apps/webui` (Next.js frontend + FastAPI backend) for incidents, metrics and RCA graph views.  
- Remediation: `remediation-controller` (Go) for playbooks, HPA‑aware scaling and Argo Rollouts integration.  
- Agent integration: `mcp-aiops-server` exposing AIOps tools to Refact Agent via MCP.  

---

## Repository Layout

The repository is structured to separate core services, apps and deployment manifests:   

```
.
├── services/
│   ├── aiops-correlator/        # Go correlator (Kafka + Neo4j + ML integration)
│   ├── remediation-controller/   # Go remediation controller (Argo Rollouts, GitLab ITSM)
│   ├── ml-anomaly-detector/     # FastAPI + scikit-learn anomaly detection
│   └── mcp-aiops-server/        # MCP server exposing AIOps tools to Refact Agent
├── apps/
│   ├── webui/
│   │   ├── backend/             # FastAPI backend for incidents and metrics
│   │   └── frontend/            # Next.js frontend (uses favicon.ico for branding)
│   └── agent/                   # Refact agent configuration (MCP servers)
├── platform-*.yaml              # Argo CD ApplicationSet, projects, secrets and policies
├── platform-aiops-correlator/   # HPA, ConfigMap and k8s glue for correlator
├── apps/kafka/                  # Local Strimzi operator manifest
├── install.sh                   # End-to-end installer (kind + Strimzi + platform bootstrap)
└── README-platform.md           # Short platform-specific README (ru)
```

This layout follows common best practices for multi‑service repositories with clear separation between services, deployment manifests, and documentation.   

---

## Quick Start (Linux / WSL2)

### Prerequisites

- Linux or WSL2 environment with Docker daemon available to the shell running `install.sh`.   
- Sufficient disk space (at least 10 GB free) and network access to pull base images.   

The installer will automatically check for and install:  

- kind, kubectl, helm  
- Go (1.23.x)  
- Node.js (LTS, used by Next.js frontend)   

### Installation

```
# In your Linux/WSL shell
git clone <your Gitverse or Gitflic repo URL> refact-agent
cd refact-agent

chmod +x install.sh
./install.sh
```

The script will:  

- create a kind cluster named `aiops-platform`;  
- build Docker images for all services;  
- load images into kind;  
- install metrics-server, Strimzi Kafka Operator and Kafka cluster;  
- install Argo CD and Argo Rollouts;  
- deploy OpenTelemetry, ClickHouse, Neo4j, Grafana, AIOps services and Web UI via Argo CD;  
- apply HPAs and platform policies.   

After 10–15 minutes (Argo CD reconciliation), core components should be running.   

---

## Accessing the Platform

Port‑forwarding commands (examples for local development):   

- Argo CD server: forward the `argocd-server` service in the `argocd` namespace to a local port.  
- Web UI: forward the `webui-frontend` service in the `platform-webui` namespace to a local port (for example, 3000).  
- Grafana: forward the `grafana` service in the `platform-observability` namespace.  
- ML Anomaly Detector: forward the `ml-anomaly-detector` service in the `platform-ml` namespace if you want to test it directly.  

Exact port‑forward commands are provided at the end of `install.sh` output so they stay in sync with any future changes.   

---

## Using the Web UI

The Web UI provides:   

- Incident list with severity, confidence and status.  
- RCA graph viewer based on Neo4j data.  
- Metrics views (MTTR, RCA accuracy, share of auto‑remediations, noise reduction).  
- Links to underlying dashboards (Grafana) and GitOps resources (Argo CD).  

The favicon and branding are defined once in the frontend assets (`apps/webui/frontend/public/favicon.ico`) and reused across the UI to keep a consistent look.   

---

## Agent / MCP Integration

The repository includes an MCP server exposing AIOps tools such as:   

- Fetching incidents and RCA details from the correlator.  
- Triggering remediation playbooks via the remediation controller.  
- Interacting with Kubernetes through an additional MCP server for cluster‑level operations.  

Configuration for Refact Agent MCP clients is stored under `apps/agent`, so you can point your Refact instance at this platform and drive end‑to‑end incident handling.   

---

## Contributing

Contributions are welcome both to the core AIOps logic (correlator, remediation, ML models) and to the GitOps/platform layer.   

- Use issues and merge requests on your primary hosting (Gitverse or Gitflic) to discuss features and bugs.  
- See `CONTRIBUTING.md` for detailed guidelines on environment setup, coding style and workflow.   
- Please also consider adding or improving documentation in both English and Russian to keep the platform accessible to a wider audience.   

---

## License

Specify your license here (for example, Apache 2.0 or MIT) and add a `LICENSE` file at the repository root so that users and contributors clearly understand usage terms.   

---

## README (русская версия)

### Обзор

Refact AIOps Platform — это экспериментальная, само‑хостимая AIOps‑платформа на базе Refact Agent для демонстрации автономного выявления инцидентов, RCA и ремедиации в Kubernetes‑среде.   

Платформа коррелирует низкоуровневые eBPF‑события с трассами OpenTelemetry и сервисными метриками, сохраняет причинно‑следственные связи в Neo4j и запускает автоматические или полуавтоматические сценарии ремедиации через Kubernetes и Argo Rollouts.   

### Основные возможности

- Инжест через Kafka (топики `ebpf-events` и `otel-spans`) для масштабируемой обработки телеметрии.   
- RCA на графе Neo4j с узлами eBPF/OTel и узлами типа `RCAFinding`.   
- ML‑детектор аномалий (FastAPI + Isolation Forest) поверх агрегированных метрик сервисов.   
- Автоматическая ремедиация через контроллер, HPA и Argo Rollouts canary‑релизы, с опциональной интеграцией c GitLab Issues в роли ITSM.   
- Полный стек наблюдаемости (OpenTelemetry, ClickHouse, Prometheus, Grafana).   
- Веб‑панель (Next.js + FastAPI) с единым favicon и стилями.   

### Быстрый старт

- Linux или WSL2, Docker, доступ к сети для загрузки базовых образов.   
- Клонировать репозиторий из Gitverse или Gitflic и запустить `./install.sh` из корня.   
- Подождать 10–15 минут, пока Argo CD развернёт все приложения и стэк AIOps станет Ready.   

Подробнее о процессе установки, архитектуре и вариантах интеграции смотри в английской части README и в файле `README-platform.md`. 
