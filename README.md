# Scorching AIOps Platform

**AI-Driven Incident Management for Kubernetes**

eBPF telemetry · Causal RCA graphs · LLM-powered remediation · GitOps

---

## What is this?

Open-source, self-hosted AIOps platform that automates the full incident lifecycle in Kubernetes: **Observe → Analyze → Plan → Apply → Verify**. Single command deployment. No cloud, no fees.

Combines eBPF kernel telemetry (Tetragon), causal graph analysis (Neo4j), and local LLM (Ollama/qwen3.5) to detect anomalies, find root causes, and remediate.

## Quick Start

```bash
git clone https://gitverse.ru/necrustulum/refact-agent.git
cd refact-agent && cp .env.example .env
./deploy-all.sh       # ~15 min
```

Open **http://localhost**. Port-forward all: `./apps/webui/aiops.sh portforward`

| Service | URL | Credentials |
|---------|-----|-------------|
| WebUI | http://localhost | — |
| ArgoCD | https://localhost:18080 | admin / (auto) |
| Grafana | http://localhost:3000 | admin / aiops-admin |
| Neo4j | http://localhost:7474 | neo4j / neo4j-aiops-password |

## 12 Microservices

| Service | Lang | Purpose |
|---------|------|---------|
| causal-ai-correlator | Python | RCA causal graphs (Granger causality) |
| aiops-orchestrator | Python | LangGraph: Observe→Analyze→Plan→Apply→Verify |
| remediation-controller | Go | YAML playbook executor via Kafka |
| llm-router | Python | Routes to optimal model (Ollama/vLLM/API) |
| business-impact-predictor | Python | Revenue impact estimation |
| neuro-symbolic-reasoner | Python | Hybrid neural + symbolic RCA |
| governance-agent | Python | GDPR/SOC2 compliance checks |
| security-agent | Python | Threat detection (crypto-mining, lateral movement) |
| alert-suppression-service | Python | Dynamic noise reduction (90th percentile) |
| model-maintenance-service | Python | Drift detection, threshold recalibration |
| webui-backend | Python | FastAPI, 47 endpoints, SSE, AI chat |
| webui-frontend | TypeScript | Next.js 15, real-time dashboard |

## Testing

```bash
./aiops-chaos-test.sh    # Kills pod, verifies recovery, tests all services and AI
```

## Requirements

Docker, kind >= 0.20, kubectl >= 1.28, helm >= 3.12, 16GB RAM, Linux kernel >= 5.8 with BTF (for eBPF)

## License

MIT

---

**На русском:** Open-source AIOps-платформа для Kubernetes. 12 микросервисов, eBPF (Tetragon), каузальные графы (Neo4j), локальная LLM (qwen3.5:2b), GitOps (ArgoCD). Развёртывание: `./deploy-all.sh`
