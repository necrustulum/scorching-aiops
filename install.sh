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

# Logging functions
log_info() { echo -e "${BLUE}ℹ ${NC}$1"; }
log_success() { echo -e "${GREEN}✓ ${NC}$1"; }
log_warning() { echo -e "${YELLOW}⚠ ${NC}$1"; }
log_error() { echo -e "${RED}✗ ${NC}$1"; }

# TUI for configuration
prompt() { 
    local p="$1"; local d="$2"; 
    read -rp "$p [$d]: " v; echo "${v:-$d}"
}

# Prerequisites check
check_prerequisites() {
    log_info "🔍 Checking prerequisites..."
    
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
        IS_WSL=true
    else
        IS_WSL=false
    fi
    
    log_success "Prerequisites check passed"
}

# Install tools
install_tools() {
    log_info "📦 Installing Kubernetes tools..."
    
    local OS=$(uname | tr '[:upper:]' '[:lower:]')
    local ARCH=$(uname -m)
    
    if [ "$ARCH" = "x86_64" ]; then
        ARCH="amd64"
    elif [ "$ARCH" = "aarch64" ]; then
        ARCH="arm64"
    fi
    
    # Install kind
    if ! command -v kind >/dev/null 2>&1; then
        log_info "Installing kind..."
        curl -fsSLo ./kind "https://kind.sigs.k8s.io/dl/v0.23.0/kind-${OS}-${ARCH}"
        chmod +x ./kind
        sudo mv ./kind /usr/local/bin/kind
        log_success "Kind installed"
    else
        log_success "Kind already installed"
    fi
    
    # Install kubectl
    if ! command -v kubectl >/dev/null 2>&1; then
        log_info "Installing kubectl..."
        KUBECTL_VERSION=$(curl -s https://storage.googleapis.com/kubernetes-release/release/stable.txt)
        curl -fsSLo ./kubectl "https://storage.googleapis.com/kubernetes-release/release/${KUBECTL_VERSION}/bin/${OS}/${ARCH}/kubectl"
        chmod +x ./kubectl
        sudo mv ./kubectl /usr/local/bin/kubectl
        log_success "Kubectl installed"
    else
        log_success "Kubectl already installed"
    fi
    
    # Install Helm
    if ! command -v helm >/dev/null 2>&1; then
        log_info "Installing Helm..."
        curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | bash
        log_success "Helm installed"
    else
        log_success "Helm already installed"
    fi
    
    # Install yq for YAML processing
    if ! command -v yq >/dev/null 2>&1; then
        log_info "Installing yq..."
        curl -fsSL https://github.com/mikefarah/yq/releases/latest/download/yq_${OS}_${ARCH} -o ./yq
        chmod +x ./yq
        sudo mv ./yq /usr/local/bin/yq
        log_success "yq installed"
    else
        log_success "yq already installed"
    fi
}

# Configuration
configure_platform() {
    log_info "🎯 Platform Configuration"
    
    CLUSTER_NAME=$(prompt "Cluster name" "aiops-platform")
    DOMAIN=$(prompt "Domain" "aiops.local")
    ADMIN_USER=$(prompt "Admin username" "admin")
    ADMIN_EMAIL=$(prompt "Admin email" "admin@${DOMAIN}")
    MODE=$(prompt "Mode (demo/prod)" "demo")
    
    # Generate secure passwords
    GRAFANA_PASSWORD=$(openssl rand -base64 16 | tr -d '/+=' | cut -c1-16)
    ARGOCD_PASSWORD=$(openssl rand -base64 16 | tr -d '/+=' | cut -c1-16)
    NEO4J_PASSWORD=$(openssl rand -base64 16 | tr -d '/+=' | cut -c1-16)
    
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
EOF

    log_success "Configuration saved to platform-config.yaml"
}

# Create Kubernetes cluster
create_cluster() {
    log_info "🔄 Creating Kubernetes cluster..."
    
    # Create kind configuration
    cat > kind-config.yaml << EOF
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
  - containerPort: 30008
    hostPort: 30008
    protocol: TCP
EOF

    kind create cluster --config kind-config.yaml
    
    # Wait for cluster to be ready
    log_info "⏳ Waiting for cluster to be ready..."
    kubectl wait --for=condition=Ready nodes --all --timeout=300s
    
    log_success "Cluster ${CLUSTER_NAME} created and ready"
}

# Install Argo CD
install_argocd() {
    log_info "📊 Installing Argo CD..."
    
    kubectl create namespace argocd --dry-run=client -o yaml | kubectl apply -f -
    kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml
    
    # Wait for Argo CD to be ready
    log_info "⏳ Waiting for Argo CD to be ready..."
    local timeout=300
    local start_time=$(date +%s)
    
    while true; do
        if kubectl get deployment argocd-server -n argocd &>/dev/null; then
            if kubectl rollout status deployment/argocd-server -n argocd --timeout=60s &>/dev/null; then
                break
            fi
        fi
        
        local current_time=$(date +%s)
        local elapsed=$((current_time - start_time))
        
        if [ $elapsed -gt $timeout ]; then
            log_error "Timeout waiting for Argo CD to be ready"
            exit 1
        fi
        
        log_info "Still waiting for Argo CD... (${elapsed}s)"
        sleep 10
    done
    
    # Update Argo CD password
    log_info "🔐 Setting Argo CD admin password..."
    kubectl -n argocd patch secret argocd-secret \
        -p "{\"stringData\": {\"admin.password\": \"$(echo -n "${ARGOCD_PASSWORD}" | base64)\"}}" || {
        log_warning "Failed to set Argo CD password, using default"
    }
    
    # Enable insecure mode for demo
    kubectl patch configmap argocd-cm -n argocd --type merge -p '{"data": {"server.insecure": "true"}}'
    
    log_success "Argo CD installed and configured"
}

# Deploy ingress controller
deploy_ingress() {
    log_info "🌐 Deploying NGINX Ingress Controller..."
    
    kubectl apply -f https://raw.githubusercontent.com/kubernetes/ingress-nginx/main/deploy/static/provider/kind/deploy.yaml
    
    # Wait for ingress controller
    log_info "⏳ Waiting for ingress controller..."
    kubectl wait --namespace ingress-nginx \
        --for=condition=ready pod \
        --selector=app.kubernetes.io/component=controller \
        --timeout=300s
    
    log_success "Ingress controller deployed"
}

# Bootstrap platform
bootstrap_platform() {
    log_info "🎊 Bootstrapping AIOps Platform..."
    
    # Apply namespaces first
    if [ -f "platform/bootstrap/namespaces.yaml" ]; then
        kubectl apply -f platform/bootstrap/namespaces.yaml
        log_success "Namespaces created"
    fi
    
    # Apply Argo CD ApplicationSet
    if [ -f "platform/bootstrap/applicationset.yaml" ]; then
        kubectl apply -f platform/bootstrap/applicationset.yaml -n argocd
        log_success "ApplicationSet deployed"
    else
        log_error "ApplicationSet not found at platform/bootstrap/applicationset.yaml"
        exit 1
    fi
    
    # Wait for applications to be created
    log_info "⏳ Waiting for applications to be created..."
    sleep 30
    
    # Check application status
    local apps_created=0
    local max_attempts=12
    local attempt=1
    
    while [ $attempt -le $max_attempts ]; do
        apps_created=$(kubectl get applications -n argocd -o name | wc -l)
        if [ $apps_created -ge 5 ]; then
            break
        fi
        log_info "Waiting for applications... (attempt $attempt/$max_attempts)"
        sleep 10
        ((attempt++))
    done
    
    if [ $apps_created -lt 5 ]; then
        log_warning "Some applications may not have been created. Continuing..."
    fi
    
    log_success "Platform bootstrap initiated with $apps_created applications"
    
    # Display access information
    display_access_info
}

display_access_info() {
    cat << EOF

🎉 AIOps Platform Installation Complete!

📊 Access URLs:
- Argo CD: https://localhost:8080 (admin / ${ARGOCD_PASSWORD})
- Grafana: http://localhost:3000 (admin / ${GRAFANA_PASSWORD}) 
- Web UI: http://localhost:30007
- Neo4j: http://localhost:30008 (neo4j / ${NEO4J_PASSWORD})

For production access with proper domain:
- Argo CD: https://argocd.${DOMAIN}
- Grafana: http://grafana.${DOMAIN}
- Web UI: http://webui.${DOMAIN}
- Neo4j: http://neo4j.${DOMAIN}:7474

🔧 Next Steps:
1. Wait for all applications to sync in Argo CD (can take 10-15 minutes)
2. Access the Web UI to view incidents and RCA
3. Configure your applications to send traces to OTel collector
4. Monitor platform health through Grafana dashboards

📈 Key Metrics to Monitor:
- MTTR (target: <15 minutes)
- RCA Accuracy (target: >85%)
- Autonomous Remediations (target: >70%)
- Alert Noise Reduction (target: >50%)

🛠️ Troubleshooting:
- Check application status: kubectl get applications -n argocd
- View pod status: kubectl get pods --all-namespaces
- Check logs: kubectl logs -f -n platform-observability deployment/otel-collector

EOF

    # Save credentials to file
    cat > platform-credentials.txt << EOF
AIOps Platform Credentials
==========================

Cluster: ${CLUSTER_NAME}
Domain: ${DOMAIN}
Mode: ${MODE}

Access URLs:
- Argo CD: https://localhost:8080
- Grafana: http://localhost:3000
- Web UI: http://localhost:30007
- Neo4j: http://localhost:30008

Credentials:
- Argo CD: admin / ${ARGOCD_PASSWORD}
- Grafana: admin / ${GRAFANA_PASSWORD}
- Neo4j: neo4j / ${NEO4J_PASSWORD}

EOF

    log_success "Credentials saved to platform-credentials.txt"
    log_warning "⚠️  Keep this file secure and do not commit to version control!"
}

# Main installation flow
main() {
    log_info "Starting AIOps Platform installation..."
    
    check_prerequisites
    install_tools
    configure_platform
    create_cluster
    deploy_ingress
    install_argocd
    bootstrap_platform
    
    log_success "🎊 AIOps Platform installation completed successfully!"
    log_info "Run 'kubectl get applications -n argocd' to check deployment status"
}

# Handle script interruption
trap 'log_error "Installation interrupted"; exit 1' INT TERM

main "$@"