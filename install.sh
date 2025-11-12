#!/usr/bin/env bash
set -euo pipefail

# One-command installer for AIOps Platform
echo "🚀 AIOps Platform Installer (Linux/WSL2)"

# TUI for configuration
prompt() { 
    local p="$1"; local d="$2"; 
    read -rp "$p [$d]: " v; echo "${v:-$d}"
}

# Prerequisites check
check_prerequisites() {
    echo "🔍 Checking prerequisites..."
    
    # Check Docker
    if ! command -v docker >/dev/null 2>&1; then
        echo "❌ Docker is required. Please install Docker first."
        exit 1
    fi
    
    # Check WSL on Windows
    if grep -q microsoft /proc/version 2>/dev/null; then
        echo "✅ Running in WSL2"
    fi
}

# Install tools
install_tools() {
    echo "📦 Installing Kubernetes tools..."
    
    local OS=$(uname | tr '[:upper:]' '[:lower:]')
    
    # Install kind
    if ! command -v kind >/dev/null 2>&1; then
        echo "Installing kind..."
        curl -fsSL https://kind.sigs.k8s.io/dl/v0.23.0/kind-${OS}-amd64 -o /usr/local/bin/kind
        chmod +x /usr/local/bin/kind
    fi
    
    # Install kubectl
    if ! command -v kubectl >/dev/null 2>&1; then
        echo "Installing kubectl..."
        curl -fsSL https://storage.googleapis.com/kubernetes-release/release/$(curl -s https://storage.googleapis.com/kubernetes-release/release/stable.txt)/bin/${OS}/amd64/kubectl -o /usr/local/bin/kubectl
        chmod +x /usr/local/bin/kubectl
    fi
    
    # Install Helm
    if ! command -v helm >/dev/null 2>&1; then
        echo "Installing Helm..."
        curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | bash
    fi
}

# Configuration
configure_platform() {
    echo "🎯 Platform Configuration"
    
    CLUSTER_NAME=$(prompt "Cluster name" "aiops-platform")
    DOMAIN=$(prompt "Domain" "aiops.local")
    ADMIN_USER=$(prompt "Admin username" "admin")
    ADMIN_EMAIL=$(prompt "Admin email" "admin@${DOMAIN}")
    MODE=$(prompt "Mode (demo/prod)" "demo")
    
    # Generate passwords
    GRAFANA_PASSWORD=$(openssl rand -base64 12)
    ARGOCD_PASSWORD=$(openssl rand -base64 12)
    NEO4J_PASSWORD=$(openssl rand -base64 12)
    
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

    echo "✅ Configuration saved to platform-config.yaml"
}

# Create Kubernetes cluster
create_cluster() {
    echo "🔄 Creating Kubernetes cluster..."
    
    kind create cluster \
        --name "${CLUSTER_NAME}" \
        --config - << EOF
kind: Cluster
apiVersion: kind.x-k8s.io/v1alpha4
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

    echo "✅ Cluster created"
}

# Install Argo CD
install_argocd() {
    echo "📊 Installing Argo CD..."
    
    kubectl create namespace argocd --dry-run=client -o yaml | kubectl apply -f -
    kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml
    
    # Wait for Argo CD
    echo "⏳ Waiting for Argo CD to be ready..."
    kubectl wait -n argocd --for=condition=available deployment/argocd-server --timeout=300s
    kubectl wait -n argocd --for=condition=available deployment/argocd-repo-server --timeout=300s
    
    # Update Argo CD password
    kubectl -n argocd patch secret argocd-secret \
        -p '{"stringData": {"admin.password": "'$(htpasswd -bnBC 10 "" "${ARGOCD_PASSWORD}" | tr -d ':\n')'"}}'
    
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

    echo "✅ Argo CD installed"
}

# Bootstrap platform
bootstrap_platform() {
    echo "🎊 Bootstrapping AIOps Platform..."
    
    # Apply root application
    kubectl apply -f platform/bootstrap/root-app.yaml
    
    # Update repository URL in ApplicationSet
    kubectl patch applicationset platform-root -n argocd --type merge \
        -p='{"spec": {"template": {"spec": {"source": {"repoURL": "'"https://github.com/$(git remote get-url origin | sed 's/.*://' | sed 's/\.git$//')"'"}}}}}'
    
    echo "✅ Platform bootstrap initiated"
    
    # Display access information
    cat << EOF

🎉 AIOps Platform Installation Complete!

📊 Access URLs:
- Argo CD: https://argocd.${DOMAIN} (admin / ${ARGOCD_PASSWORD})
- Grafana: http://grafana.${DOMAIN} (admin / ${GRAFANA_PASSWORD})
- Web UI: http://webui.${DOMAIN}
- Neo4j: http://neo4j.${DOMAIN}:7474 (neo4j / ${NEO4J_PASSWORD})

🔧 Next Steps:
1. Wait for all applications to sync in Argo CD
2. Access the Web UI to view incidents and RCA
3. Configure your applications to send traces to OTel collector

📈 Metrics to monitor:
- MTTR (target: <15 minutes)
- RCA Accuracy (target: >85%)
- Autonomous Remediations (target: >70%)

EOF
}

# Main installation flow
main() {
    check_prerequisites
    install_tools
    configure_platform
    create_cluster
    install_argocd
    bootstrap_platform
}

main "$@"