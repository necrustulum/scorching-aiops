#!/usr/bin/env bash
set -euo pipefail

# One-command installer for AIOps Platform
echo "🚀 AIOps Platform Installer (Linux/WSL2)"

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# TUI for configuration
prompt() { 
    local p="$1"; local d="$2"; 
    read -rp "$p [$d]: " v; echo "${v:-$d}"
}

# Logging functions
log_info() { echo -e "${BLUE}ℹ️  $1${NC}"; }
log_success() { echo -e "${GREEN}✅ $1${NC}"; }
log_warning() { echo -e "${YELLOW}⚠️  $1${NC}"; }
log_error() { echo -e "${RED}❌ $1${NC}"; }

# Prerequisites check
check_prerequisites() {
    log_info "Checking prerequisites..."
    
    # Check Docker
    if ! command -v docker >/dev/null 2>&1; then
        log_error "Docker is required. Please install Docker first."
        exit 1
    fi
    
    # Check Docker daemon is running
    if ! docker info >/dev/null 2>&1; then
        log_error "Docker daemon is not running. Please start Docker."
        exit 1
    fi
    
    # Check WSL on Windows
    if grep -q microsoft /proc/version 2>/dev/null; then
        log_success "Running in WSL2"
    fi
    
    # Check available disk space (at least 10GB free)
    local available_space=$(df / | awk 'NR==2 {print $4}')
    if [ "$available_space" -lt 10485760 ]; then
        log_warning "Low disk space. Recommended: at least 10GB free"
    fi
    
    log_success "Prerequisites check passed"
}

# Install required tools
install_tools() {
    log_info "Installing Kubernetes tools..."
    
    local OS=$(uname | tr '[:upper:]' '[:lower:]')
    local ARCH=$(uname -m)
    
    # Install kind
    if ! command -v kind >/dev/null 2>&1; then
        log_info "Installing kind..."
        curl -fsSL https://kind.sigs.k8s.io/dl/v0.23.0/kind-${OS}-amd64 -o /tmp/kind
        chmod +x /tmp/kind
        sudo mv /tmp/kind /usr/local/bin/kind
    fi
    
    # Install kubectl
    if ! command -v kubectl >/dev/null 2>&1; then
        log_info "Installing kubectl..."
        curl -fsSL https://storage.googleapis.com/kubernetes-release/release/$(curl -s https://storage.googleapis.com/kubernetes-release/release/stable.txt)/bin/${OS}/amd64/kubectl -o /tmp/kubectl
        chmod +x /tmp/kubectl
        sudo mv /tmp/kubectl /usr/local/bin/kubectl
    fi
    
    # Install Helm
    if ! command -v helm >/dev/null 2>&1; then
        log_info "Installing Helm..."
        curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | bash
    fi
    
    # Install Go (for building services)
    if ! command -v go >/dev/null 2>&1; then
        log_info "Installing Go..."
        wget -q https://golang.org/dl/go1.21.0.linux-amd64.tar.gz -O /tmp/go1.21.0.linux-amd64.tar.gz
        sudo tar -C /usr/local -xzf /tmp/go1.21.0.linux-amd64.tar.gz
        export PATH=$PATH:/usr/local/go/bin
        echo 'export PATH=$PATH:/usr/local/go/bin' >> ~/.bashrc
        source ~/.bashrc
    fi
    
    # Install Node.js (for web UI)
    if ! command -v node >/dev/null 2>&1; then
        log_info "Installing Node.js..."
        curl -fsSL https://deb.nodesource.com/setup_18.x | sudo -E bash -
        sudo apt-get install -y nodejs
    fi
    
    log_success "All tools installed successfully"
}

# Build all services
build_services() {
    log_info "Building all services..."
    
    # Build AIOps correlator
    log_info "Building AIOps correlator..."
    cd services/aiops-correlator
    if [ ! -f "go.mod" ]; then
        log_error "aiops-correlator go.mod not found"
        exit 1
    fi
    go mod download
    CGO_ENABLED=0 GOOS=linux go build -o aiops-correlator main.go
    docker build -t ghcr.io/your-org/aiops-correlator:latest .
    cd ../..
    
    # Build remediation controller
    log_info "Building remediation controller..."
    cd services/remediation-controller
    if [ ! -f "go.mod" ]; then
        log_error "remediation-controller go.mod not found"
        exit 1
    fi
    go mod download
    CGO_ENABLED=0 GOOS=linux go build -o remediation-controller main.go
    docker build -t ghcr.io/your-org/remediation-controller:latest .
    cd ../..
    
    # Build MCP AIOps server
    log_info "Building MCP AIOps server..."
    cd services/mcp-aiops-server
    if [ -f "requirements.txt" ]; then
        pip3 install -r requirements.txt
    fi
    docker build -t ghcr.io/your-org/mcp-aiops-server:latest .
    cd ../..
    
    # Build web UI
    log_info "Building web UI..."
    cd apps/webui/frontend
    if [ -f "package.json" ]; then
        npm ci
        npm run build
        docker build -t ghcr.io/your-org/aiops-webui:latest .
    else
        log_warning "Web UI package.json not found, skipping build"
    fi
    cd ../../..
    
    log_success "All services built successfully"
}

# Platform configuration
configure_platform() {
    log_info "Platform Configuration"
    
    CLUSTER_NAME=$(prompt "Cluster name" "aiops-platform")
    DOMAIN=$(prompt "Domain" "aiops.local")
    ADMIN_USER=$(prompt "Admin username" "admin")
    ADMIN_EMAIL=$(prompt "Admin email" "admin@${DOMAIN}")
    MODE=$(prompt "Mode (demo/prod)" "demo")
    
    # Generate secure passwords
    GRAFANA_PASSWORD=$(openssl rand -base64 12 2>/dev/null || date +%s | sha256sum | base64 | head -c 12)
    ARGOCD_PASSWORD=$(openssl rand -base64 12 2>/dev/null || date +%s | sha256sum | base64 | head -c 12)
    NEO4J_PASSWORD=$(openssl rand -base64 12 2>/dev/null || date +%s | sha256sum | base64 | head -c 12)
    
    # Create platform configuration
    cat > platform-config.yaml << EOF
cluster:
  name: ${CLUSTER_NAME}
  domain: ${DOMAIN}
  mode: ${MODE}

auth:
  admin_user: ${ADMIN_USER}
  admin_email: ${ADMIN_EMAIL}
  grafana_password: ${GRAFANA_PASSWORD}
  argocd_password: ${ARGOCD_PASSWORD}
  neo4j_password: ${NEO4J_PASSWORD}

features:
  ebpf_tracing: true
  autonomous_remediation: true
  rca_correlation: true
  agent_integration: true
  mcp_servers: true

metrics:
  mttr_target: 15
  rca_accuracy_target: 85
  autonomy_target: 70
  noise_reduction_target: 50
EOF

    log_success "Configuration saved to platform-config.yaml"
}

# Create Kubernetes cluster with Kind
create_cluster() {
    log_info "Creating Kubernetes cluster..."
    
    # Create Kind cluster configuration
    cat > kind-cluster.yaml << EOF
kind: Cluster
apiVersion: kind.x-k8s.io/v1alpha4
name: ${CLUSTER_NAME}
nodes:
- role: control-plane
  kubeadmConfigPatches:
  - |
    kind: InitConfiguration
    nodeRegistration:
      kubeletExtraArgs:
        node-labels: "ingress-ready=true"
  extraPortMappings:
  - containerPort: 80
    hostPort: 80
    protocol: TCP
  - containerPort: 443
    hostPort: 443
    protocol: TCP
  - containerPort: 30007
    hostPort: 30007
    protocol: TCP
  - containerPort: 3000
    hostPort: 3000
    protocol: TCP
  - containerPort: 8000
    hostPort: 8000
    protocol: TCP
EOF

    # Create the cluster
    kind create cluster --config kind-cluster.yaml
    
    # Wait for cluster to be ready
    kubectl wait --for=condition=Ready nodes --all --timeout=300s
    
    log_success "Cluster created successfully"
}

# Install Argo CD
install_argocd() {
    log_info "Installing Argo CD..."
    
    # Create argocd namespace
    kubectl create namespace argocd --dry-run=client -o yaml | kubectl apply -f -
    
    # Install Argo CD
    kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml
    
    # Wait for Argo CD to be ready
    log_info "Waiting for Argo CD to be ready..."
    kubectl wait -n argocd --for=condition=available deployment/argocd-server --timeout=300s
    kubectl wait -n argocd --for=condition=available deployment/argocd-repo-server --timeout=300s
    
    # Update Argo CD password
    kubectl -n argocd patch secret argocd-secret \
        -p '{"stringData": {"admin.password": "'$(htpasswd -bnBC 10 "" "${ARGOCD_PASSWORD}" 2>/dev/null | tr -d ':\n' || echo "${ARGOCD_PASSWORD}")'"}}' || true
    
    # Create ingress for Argo CD
    kubectl apply -n argocd -f - << EOF
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: argocd-server
  annotations:
    nginx.ingress.kubernetes.io/backend-protocol: "HTTPS"
    nginx.ingress.kubernetes.io/ssl-passthrough: "true"
spec:
  ingressClassName: nginx
  rules:
  - host: "argocd.${DOMAIN}"
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: argocd-server
            port:
              name: https
EOF

    log_success "Argo CD installed successfully"
}

# Configure Refact Agent with MCP
configure_refact_agent() {
    log_info "Configuring Refact Agent with MCP..."
    
    # Apply MCP server configuration
    kubectl apply -f apps/agent/refact-agent-mcp.yaml
    
    # Wait for agent to be ready
    kubectl wait --for=condition=ready pod -l app=refact-agent -n platform-agent --timeout=300s 2>/dev/null || log_warning "Refact Agent not ready yet, continuing..."
    
    log_success "Refact Agent configured with MCP tools"
}

# Load images to Kind cluster
load_images_to_kind() {
    log_info "Loading Docker images to Kind cluster..."
    
    # Load all service images
    local images=(
        "ghcr.io/your-org/aiops-correlator:latest"
        "ghcr.io/your-org/remediation-controller:latest" 
        "ghcr.io/your-org/mcp-aiops-server:latest"
        "ghcr.io/your-org/aiops-webui:latest"
    )
    
    for image in "${images[@]}"; do
        if docker image inspect "$image" &> /dev/null; then
            kind load docker-image "$image" --name "${CLUSTER_NAME}"
            log_success "Loaded $image"
        else
            log_warning "Image $image not found, skipping"
        fi
    done
}

# Bootstrap platform applications
bootstrap_platform() {
    log_info "Bootstrapping AIOps Platform..."
    
    # Apply root application
    kubectl apply -f platform/bootstrap/root-app.yaml
    
    # Update repository URL in ApplicationSet (if running from different repo)
    local current_repo=$(git remote get-url origin 2>/dev/null || echo "https://github.com/your-org/aiops-platform.git")
    kubectl patch applicationset platform-root -n argocd --type merge \
        -p='{"spec": {"template": {"spec": {"source": {"repoURL": "'"${current_repo}"'"}}}}}' 2>/dev/null || true
    
    log_info "Platform bootstrap initiated"
    
    # Display access information
    cat << EOF

🎉 AIOps Platform Installation Complete!

📊 Access URLs:
- Argo CD: https://argocd.${DOMAIN} (admin / ${ARGOCD_PASSWORD})
- Grafana: http://grafana.${DOMAIN} (admin / ${GRAFANA_PASSWORD})
- Web UI: http://webui.${DOMAIN}
- Neo4j: http://neo4j.${DOMAIN}:7474 (neo4j / ${NEO4J_PASSWORD})

🔧 Components:
- eBPF Monitoring: Tetragon + Tracing Policies
- RCA Correlation: eBPF ↔ OTel correlation engine  
- Autonomous Remediation: Playbook execution engine
- MCP Integration: Refact Agent with AIOps tools
- GitOps: Argo CD application management

📈 Target Metrics:
- MTTR: <15 minutes
- RCA Accuracy: >85%  
- Autonomous Remediations: >70%
- Alert Noise Reduction: >50%

🚀 Next Steps:
1. Wait for all applications to sync in Argo CD (check with: kubectl get applications -n argocd)
2. Access the Web UI to view incidents and RCA
3. Configure your applications to send traces to OTel collector
4. Run e2e tests: ./tests/e2e/test_rca_remediation.py

🔍 Verification:
- Check cluster status: kubectl get pods -A
- Check Argo CD apps: kubectl get applications -n argocd
- Run health check: curl http://webui.${DOMAIN}/api/health

EOF
}

# Health check function
health_check() {
    log_info "Running health checks..."
    
    # Check cluster status
    if kubectl cluster-info > /dev/null 2>&1; then
        log_success "Kubernetes cluster is healthy"
    else
        log_error "Kubernetes cluster is not accessible"
        return 1
    fi
    
    # Check Argo CD
    if kubectl get deployments -n argocd argocd-server > /dev/null 2>&1; then
        log_success "Argo CD is running"
    else
        log_error "Argo CD is not running"
        return 1
    fi
    
    # Check core services
    local services=(
        "argo-cd"
        "platform-observability" 
        "platform-neo4j"
        "platform-tetragon"
    )
    
    for ns in "${services[@]}"; do
        if kubectl get namespace "$ns" > /dev/null 2>&1; then
            log_success "Namespace $ns exists"
        else
            log_warning "Namespace $ns not found"
        fi
    done
    
    log_success "Health checks completed"
}

# Cleanup function
cleanup() {
    log_info "Cleaning up temporary files..."
    rm -f kind-cluster.yaml platform-config.yaml
    log_success "Cleanup completed"
}

# Main installation flow
main() {
    log_info "Starting AIOps Platform installation..."
    
    # Set up error handling
    trap 'log_error "Installation failed at line $LINENO"; cleanup; exit 1' ERR
    
    # Execute installation steps
    check_prerequisites
    install_tools
    configure_platform
    create_cluster
    build_services
    load_images_to_kind
    install_argocd
    configure_refact_agent
    bootstrap_platform
    health_check
    
    # Final cleanup
    cleanup
    
    log_success "AIOps Platform installation completed successfully!"
    log_info "Check the output above for access details and next steps."
}

# Check if help is requested
if [[ "$1" == "--help" || "$1" == "-h" ]]; then
    echo "AIOps Platform Installer"
    echo "Usage: $0 [OPTIONS]"
    echo ""
    echo "Options:"
    echo "  -h, --help    Show this help message"
    echo "  --health      Run health checks only"
    echo "  --cleanup     Clean up temporary files"
    echo ""
    echo "This script will:"
    echo "1. Check prerequisites (Docker, tools)"
    echo "2. Install required tools (kubectl, kind, helm, Go, Node.js)"
    echo "3. Build all services (Go services, web UI, MCP server)"
    echo "4. Create Kubernetes cluster with Kind"
    echo "5. Install and configure Argo CD"
    echo "6. Configure Refact Agent with MCP integration"
    echo "7. Bootstrap all platform applications"
    echo "8. Run health checks"
    exit 0
fi

# Health check only mode
if [[ "$1" == "--health" ]]; then
    health_check
    exit 0
fi

# Cleanup only mode  
if [[ "$1" == "--cleanup" ]]; then
    cleanup
    exit 0
fi

# Run main installation
main "$@"