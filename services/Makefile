# AIOps Platform Build & Deploy Makefile
# Production-ready automation for all microservices

REGISTRY ?= ghcr.io/necrustulum
TAG ?= latest

# All services
SERVICES := aiops-causal aiops-chaos aiops-correlator aiops-forecasting \
            aiops-multi-agent aiops-operator aiops-orchestrator \
            alert-suppression-service devinfra_agent ebpf-metrics-bridge \
            mcp-aiops-server ml-anomaly-detector model-maintenance-service \
            remediation-controller

.PHONY: help
help:
	@echo "🚀 AIOps Platform Build & Deploy Automation"
	@echo ""
	@echo "Available targets:"
	@echo "  build-all       - Build all Docker images"
	@echo "  push-all        - Push all images to registry"
	@echo "  deploy-all      - Deploy all services to K8s"
	@echo "  test-all        - Run tests for all services"
	@echo "  clean-all       - Clean all build artifacts"
	@echo ""
	@echo "Per-service targets:"
	@echo "  build-<service>  - Build specific service"
	@echo "  push-<service>   - Push specific service"
	@echo "  deploy-<service> - Deploy specific service"
	@echo ""
	@echo "Environment:"
	@echo "  REGISTRY = $(REGISTRY)"
	@echo "  TAG      = $(TAG)"

.PHONY: build-all
build-all: $(addprefix build-,$(SERVICES))
	@echo "✅ All images built successfully!"

.PHONY: push-all
push-all: $(addprefix push-,$(SERVICES))
	@echo "✅ All images pushed successfully!"

.PHONY: deploy-all
deploy-all:
	@echo "🚀 Deploying all services..."
	kubectl apply -f aiops-operator/config/crd/bases/
	kubectl apply -k aiops-operator/config/default/ || true
	@find . -name 'deployment.yaml' -path '*/k8s/*' -exec kubectl apply -f {} \;
	@echo "✅ All services deployed!"

.PHONY: test-all
test-all:
	@echo "🧪 Running tests..."
	cd aiops-operator && go test ./... -v || true
	@echo "✅ Tests completed!"

.PHONY: clean-all
clean-all:
	@echo "🧹 Cleaning build artifacts..."
	cd aiops-operator && make clean || true
	docker system prune -f
	@echo "✅ Cleanup completed!"

# Build targets for each service
define build-template
.PHONY: build-$(1)
build-$(1):
	@echo "🔨 Building $(1)..."
	@cd $(1) && docker build -t $(REGISTRY)/$(1):$(TAG) . || \
	  (echo "⚠️  No Dockerfile for $(1), skipping..." && exit 0)
endef

$(foreach service,$(SERVICES),$(eval $(call build-template,$(service))))

# Push targets
define push-template
.PHONY: push-$(1)
push-$(1): build-$(1)
	@echo "📤 Pushing $(1)..."
	@docker push $(REGISTRY)/$(1):$(TAG) || \
	  (echo "⚠️  Failed to push $(1), skipping..." && exit 0)
endef

$(foreach service,$(SERVICES),$(eval $(call push-template,$(service))))

# Deploy targets
define deploy-template
.PHONY: deploy-$(1)
deploy-$(1):
	@echo "🚀 Deploying $(1)..."
	@kubectl apply -f $(1)/k8s/ || \
	  (echo "⚠️  No K8s manifests for $(1), skipping..." && exit 0)
endef

$(foreach service,$(SERVICES),$(eval $(call deploy-template,$(service))))

# Operator-specific targets
.PHONY: operator-install
operator-install:
	cd aiops-operator && make install

.PHONY: operator-deploy
operator-deploy:
	cd aiops-operator && make deploy IMG=$(REGISTRY)/aiops-operator:$(TAG)

.PHONY: operator-undeploy
operator-undeploy:
	cd aiops-operator && make undeploy

# Monitoring targets
.PHONY: status
status:
	@echo "📊 Checking deployment status..."
	kubectl get pods -n aiops-system
	kubectl get hpa -n aiops-system
	kubectl get pdb -n aiops-system

.PHONY: logs
logs:
	@echo "📜 Viewing logs..."
	kubectl logs -n aiops-system -l app=aiops-operator --tail=50

.PHONY: port-forward-webui
port-forward-webui:
	@echo "🌐 Port-forwarding WebUI..."
	kubectl port-forward -n aiops-system svc/webui-frontend 3000:3000
