.PHONY: build push deploy test clean

# ИСПРАВЛЕНИЕ: было ghcr.io/your-org/ — плейсхолдер, несовместимый с реальными push/pull.
# Остальные файлы (deploy.sh, services/aiops-operator/k8s/deployment.yaml)
# используют ghcr.io/necrustulum/ — приведены к единому значению.
REGISTRY ?= ghcr.io/necrustulum

# Build all services
build:
	@echo "Building AIOps correlator..."
	cd services/aiops-correlator && go build -o aiops-correlator main.go
	docker build -t $(REGISTRY)/aiops-correlator:latest services/aiops-correlator
	
	@echo "Building remediation controller..."
	cd services/remediation-controller && go build -o remediation-controller main.go  
	docker build -t $(REGISTRY)/remediation-controller:latest services/remediation-controller
	
	@echo "Building web UI..."
	cd apps/webui/frontend && npm run build
	docker build -t $(REGISTRY)/aiops-webui:latest apps/webui/frontend

# Push images to registry
push:
	docker push $(REGISTRY)/aiops-correlator:latest
	docker push $(REGISTRY)/remediation-controller:latest
	docker push $(REGISTRY)/aiops-webui:latest

# Deploy to cluster
deploy:
	kubectl apply -f platform/bootstrap/root-app.yaml

# Run tests
test:
	@echo "Running e2e tests..."
	cd tests/e2e && python -m pytest test_rca_remediation.py -v

# Clean build artifacts
clean:
	rm -f services/aiops-correlator/aiops-correlator
	rm -f services/remediation-controller/remediation-controller
	rm -rf apps/webui/frontend/.next

# Install dependencies
deps:
	cd services/aiops-correlator && go mod download
	cd services/remediation-controller && go mod download
	cd apps/webui/frontend && npm ci

# One-command setup
setup: deps build push deploy

help:
	@echo "Available targets:"
	@echo "  build    - Build all services"
	@echo "  push     - Push images to registry" 
	@echo "  deploy   - Deploy to Kubernetes"
	@echo "  test     - Run e2e tests"
	@echo "  clean    - Clean build artifacts"
	@echo "  deps     - Install dependencies"
	@echo "  setup    - Complete setup (deps + build + push + deploy)"
	@echo ""
	@echo "Override registry: make build REGISTRY=your-registry.io/your-org"
