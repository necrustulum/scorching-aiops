#!/usr/bin/env bash
set -euo pipefail

echo "🚀 AIOps Platform Installer"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

log_info() { echo -e "${BLUE}ℹ ${NC}$1"; }
log_success() { echo -e "${GREEN}✓ ${NC}$1"; }
log_error() { echo -e "${RED}✗ ${NC}$1"; }

check_prerequisites() {
    log_info "🔍 Checking prerequisites..."
    
    if ! command -v docker >/dev/null 2>&1; then
        log_error "Docker is required"
        exit 1
    fi
    
    if ! docker info >/dev/null 2>&1; then
        log_error "Docker daemon is not running"
        exit 1
    fi
    
    log_success "Prerequisites check passed"
}

install_tools() {
    log_info "📦 Installing Kubernetes tools..."
    
    local OS=$(uname | tr '[:upper:]' '[:lower:]')
    local ARCH=$(uname -m)
    [ "$ARCH" = "x86_64" ] && ARCH="amd64"
    [ "$ARCH" = "aarch64" ] && ARCH="arm64"
    
    # Install kind
    if ! command -v kind >/dev/null 2>&1; then
        curl -fsSLo ./kind "https://kind.sigs.k8s.io/dl/v0.23.0/kind-${OS}-${ARCH}"
        chmod +x ./kind
        sudo mv ./kind /usr/local/bin/kind
    fi
    
    # Install kubectl
    if ! command -v kubectl >/dev/null 2>&1; then
        KUBECTL_VERSION=$(curl -s https://storage.googleapis.com/kubernetes-release/release/stable.txt)
        curl -fsSLo ./kubectl "https://storage.googleapis.com/kubernetes-release/release/${KUBECTL_VERSION}/bin/${OS}/${ARCH}/kubectl"
        chmod +x ./kubectl
        sudo mv ./kubectl /usr/local/bin/kubectl
    fi
    
    # Install Helm
    if ! command -v helm >/dev/null 2>&1; then
        curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | bash
    fi
    
    log_success "Kubernetes tools installed"
}

create_cluster() {
    log_info "🔄 Creating Kubernetes cluster..."
    
    cat > kind-config.yaml << EOF
kind: Cluster
apiVersion: kind.x-k8s.io/v1alpha4
name: aiops-platform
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
EOF

    kind create cluster --config kind-config.yaml
    kubectl wait --for=condition=Ready nodes --all --timeout=300s
    log_success "Cluster created"
}

bootstrap_platform() {
    log_info "🎊 Bootstrapping AIOps Platform..."
    
    # Install Argo CD
    kubectl create namespace argocd --dry-run=client -o yaml | kubectl apply -f -
    kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml
    
    # Wait for Argo CD
    kubectl wait --for=condition=available deployment/argocd-server -n argocd --timeout=300s
    
    # Apply bootstrap resources
    kubectl apply -f platform/bootstrap/namespaces.yaml
    kubectl apply -f platform/bootstrap/argocd-project.yaml
    kubectl apply -f platform/bootstrap/network-policies.yaml
    kubectl apply -f platform/bootstrap/production-secrets.yaml
    
    # Apply root application
    kubectl apply -f platform/bootstrap/root-app.yaml
    
    log_success "Platform bootstrap initiated"
}

display_access_info() {
    cat << EOF

🎉 AIOps Platform Installation Complete!

📊 To access the platform, run these commands:

1. Argo CD (GitOps):
   kubectl port-forward -n argocd svc/argocd-server 8080:443 --address 0.0.0.0 &
   Open: https://localhost:8080
   Username: admin
   Password: $(kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath="{.data.password}" | base64 -d)

2. Web UI:
   kubectl port-forward -n platform-webui svc/webui-frontend 3000:80 --address 0.0.0.0 &
   Open: http://localhost:3000

3. Grafana:
   kubectl port-forward -n platform-observability svc/grafana 3001:3000 --address 0.0.0.0 &
   Open: http://localhost:3001
   Username: admin
   Password: refact-aiops

🔧 Next Steps:
1. Wait for applications to sync in Argo CD (10-15 minutes)
2. Access the Web UI to view incidents and RCA
3. Configure your applications to send traces to OTel collector

EOF
}

main() {
    log_info "Starting AIOps Platform installation..."
    check_prerequisites
    install_tools
    create_cluster
    bootstrap_platform
    display_access_info
    log_success "🎊 Installation completed successfully!"
}

trap 'log_error "Installation interrupted"; exit 1' INT TERM
main "$@"