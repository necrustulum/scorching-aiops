#!/usr/bin/env bash
# =============================================================================
# Deploy All - Full Automated Deployment
# Single command to deploy entire AIOps platform
# =============================================================================

set -euo pipefail

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
MAGENTA='\033[0;35m'
NC='\033[0m'

log_info() { echo -e "${GREEN}[✓]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[!]${NC} $1"; }
log_error() { echo -e "${RED}[✗]${NC} $1"; }
log_step() { echo -e "${BLUE}[→]${NC} $1"; }
log_section() { echo -e "${MAGENTA}╔══════════════════════════════════════════════════════════════╗${NC}"; echo -e "${MAGENTA}║${NC} ${CYAN}$1${NC}"; echo -e "${MAGENTA}╚══════════════════════════════════════════════════════════════╝${NC}"; }

ENV_FILE=".env"
PORT_FORWARD_PIDS=()

# ==========================
# CLEANUP & TRAP
# ==========================

cleanup() {
    if [ ${#PORT_FORWARD_PIDS[@]} -gt 0 ]; then
        log_info "Stopping port forwards..."
        for pid in "${PORT_FORWARD_PIDS[@]}"; do
            kill "$pid" 2>/dev/null || true
        done
    fi
}

trap cleanup EXIT INT TERM

# ==========================
# CONFIGURATION
# ==========================

load_config() {
    if [ ! -f "$ENV_FILE" ]; then
        log_error "Configuration file not found: $ENV_FILE"
        log_info "Run: ${CYAN}./setup.sh${NC} first to configure"
        exit 1
    fi
    
    log_info "Loading configuration from $ENV_FILE"
    # shellcheck disable=SC1090
    set -a
    source "$ENV_FILE"
    set +a
    
    # Validate required variables
    if [ -z "${GITHUB_USERNAME:-}" ]; then
        log_error "GITHUB_USERNAME not set in $ENV_FILE"
        exit 1
    fi
    
    log_info "Configuration loaded"
}

# ==========================
# DEPENDENCY CHECKS
# ==========================

check_dependencies() {
    log_section "Checking Dependencies"
    
    local missing=0
    
    # Check kubectl and kind (required)
    for cmd in kubectl kind; do
        if command -v "$cmd" &> /dev/null; then
            log_info "$cmd: $(command -v "$cmd")"
        else
            log_error "$cmd: not found"
            ((missing++))
        fi
    done
    
    # Check container runtime (Docker OR Podman)
    local has_runtime=0
    if command -v docker &> /dev/null; then
        log_info "docker: $(command -v docker)"
        has_runtime=1
        export CONTAINER_RUNTIME="docker"
    elif command -v podman &> /dev/null; then
        log_info "podman: $(command -v podman)"
        has_runtime=1
        export CONTAINER_RUNTIME="podman"
        log_warn "Using Podman instead of Docker (experimental)"
    else
        log_error "No container runtime found (need Docker or Podman)"
        ((missing++))
    fi
    
    if [ $missing -gt 0 ]; then
        log_error "$missing dependencies missing!"
        exit 1
    fi
    
    log_info "All dependencies present"
}

# ==========================
# INFRASTRUCTURE SETUP
# ==========================

deploy_infrastructure() {
    log_section "Deploying Infrastructure"
    
    if [ ! -f "./aiops.sh" ]; then
        log_error "aiops.sh not found in current directory"
        exit 1
    fi
    
    # Check if cluster already exists
    if kind get clusters 2>/dev/null | grep -q "^aiops$"; then
        log_warn "Cluster 'aiops' already exists"
        if prompt_yes_no "Destroy and recreate?" "n"; then
            log_step "Destroying existing cluster..."
            ./aiops.sh destroy
        else
            log_info "Using existing cluster"
            return 0
        fi
    fi
    
    log_step "Running: ./aiops.sh init"
    
    # ✅ Export KIND_EXPERIMENTAL_PROVIDER if using Podman
    if [ "${CONTAINER_RUNTIME:-docker}" = "podman" ]; then
        export KIND_EXPERIMENTAL_PROVIDER=podman
        log_info "Setting KIND_EXPERIMENTAL_PROVIDER=podman"
    fi
    
    ./aiops.sh init
    
    log_info "Infrastructure deployed"
}

# ==========================
# OLLAMA DEPLOYMENT
# ==========================

deploy_ollama() {
    log_section "Deploying Ollama (FREE LLM)"
    
    if [ "${LLM_BACKEND:-auto}" = "anthropic" ]; then
        log_warn "Skipping Ollama (backend set to 'anthropic')"
        return 0
    fi
    
    log_step "Creating namespace..."
    kubectl create namespace platform-ml --dry-run=client -o yaml | kubectl apply -f -
    
    log_step "Deploying Ollama..."
    if [ -f "apps/agent/ollama/deployment.yaml" ]; then
        kubectl apply -f apps/agent/ollama/deployment.yaml
    elif [ -f "OLLAMA_deployment.yaml" ]; then
        kubectl apply -f OLLAMA_deployment.yaml
    else
        log_error "Ollama deployment.yaml not found!"
        return 1
    fi
    
    log_step "Waiting for Ollama to be ready (this may take a few minutes)..."
    kubectl wait --for=condition=ready pod -l app=ollama -n platform-ml --timeout=300s || {
        log_warn "Ollama pod not ready yet, continuing anyway..."
    }
    
    log_info "Ollama deployed"
}

# ==========================
# BUILD & PUSH IMAGES
# ==========================

build_and_push_images() {
    log_section "Building & Pushing Docker Images"
    
    if [ ! -f "./build-and-push.sh" ]; then
        log_error "build-and-push.sh not found"
        exit 1
    fi
    
    # Determine push target
    local push_target="github"
    if [ "${USE_GITVERSE:-false}" = "true" ]; then
        push_target="both"
    fi
    
    # Check tokens
    echo ""
    if [ "$push_target" = "both" ] || [ "$push_target" = "github" ]; then
        if [ -z "${GITHUB_TOKEN:-}" ]; then
            log_warn "GITHUB_TOKEN not set - will use interactive login"
            log_info "Create token at: https://github.com/settings/tokens"
            log_info "Scopes needed: write:packages, read:packages"
        else
            log_info "GitHub token found"
        fi
    fi
    
    if [ "$push_target" = "both" ] || [ "$push_target" = "gitverse" ]; then
        if [ -z "${GITVERSE_TOKEN:-}" ]; then
            log_warn "GITVERSE_TOKEN not set - will use interactive login"
            log_info "Create token at: https://gitverse.ru/user/settings/tokens"
            log_info "Scopes needed: write:packages, read:packages"
            log_info "GitVerse uses format: gitverse.ru/username/image:tag"
        else
            log_info "GitVerse token found"
        fi
    fi
    echo ""
    
    export PUSH_TARGET="$push_target"
    export VERSION="${VERSION:-latest}"
    
    log_step "Building images with PUSH_TARGET=$push_target"
    
    # Run build script with auto-yes
    echo "y" | ./build-and-push.sh || {
        log_error "Build failed!"
        exit 1
    }
    
    log_info "Images built and pushed"
}

# ==========================
# COMPONENT DEPLOYMENT
# ==========================

deploy_components() {
    log_section "Deploying Components"
    
    local components=()
    
    if [ "${DEPLOY_MODE:-full}" = "full" ] || [ "${DEPLOY_MODE}" = "minimal" ]; then
        components=(
            "services/causal-ai-correlator/deployment.yaml"
            "services/business-impact-predictor/deployment.yaml"
            "apps/agent/governance-agent/deployment.yaml"
            "apps/agent/llm-router/deployment.yaml"
            "services/neuro-symbolic-reasoner/deployment.yaml"
            "apps/agent/security-agent/deployment.yaml"
        )
    fi
    
    # Create namespaces
    log_step "Creating namespaces..."
    kubectl create namespace platform-ml --dry-run=client -o yaml | kubectl apply -f -
    kubectl create namespace platform-aiops-correlator --dry-run=client -o yaml | kubectl apply -f -
    
    # Deploy components
    for component in "${components[@]}"; do
        if [ -f "$component" ]; then
            log_step "Deploying $(basename "$(dirname "$component")")..."
            kubectl apply -f "$component" || log_warn "Failed to deploy $component"
        else
            log_warn "Component not found: $component"
        fi
    done
    
    log_info "Components deployed"
}

# ==========================
# HEALTH CHECKS
# ==========================

wait_for_pods() {
    log_section "Waiting for Pods to be Ready"
    
    local namespaces=("platform-ml" "platform-aiops-correlator" "argocd")
    
    for ns in "${namespaces[@]}"; do
        if kubectl get namespace "$ns" &>/dev/null; then
            log_step "Checking namespace: $ns"
            
            # Wait for pods with timeout
            kubectl wait --for=condition=ready pod --all -n "$ns" --timeout=180s 2>/dev/null || {
                log_warn "Some pods in $ns not ready yet"
            }
        fi
    done
    
    log_info "Health checks complete"
}

show_pod_status() {
    log_section "Pod Status"
    
    echo ""
    kubectl get pods -n platform-ml -o wide 2>/dev/null || log_warn "No pods in platform-ml"
    echo ""
    kubectl get pods -n platform-aiops-correlator -o wide 2>/dev/null || log_warn "No pods in platform-aiops-correlator"
    echo ""
}

# ==========================
# PORT FORWARDING
# ==========================

setup_port_forwards() {
    if [ "${AUTO_PORT_FORWARD:-true}" != "true" ]; then
        log_warn "Auto port forwarding disabled"
        return 0
    fi
    
    log_section "Setting up Port Forwards"
    
    # ArgoCD
    local argocd_port="${ARGOCD_PORT:-8080}"
    if kubectl get svc argocd-server -n argocd &>/dev/null; then
        log_step "Port forwarding ArgoCD: localhost:$argocd_port"
        kubectl port-forward -n argocd svc/argocd-server "$argocd_port":443 &>/dev/null &
        PORT_FORWARD_PIDS+=($!)
    fi
    
    # LLM Router
    local llm_port="${LLM_ROUTER_PORT:-8081}"
    if kubectl get svc llm-router -n platform-ml &>/dev/null; then
        log_step "Port forwarding LLM Router: localhost:$llm_port"
        kubectl port-forward -n platform-ml svc/llm-router "$llm_port":8080 &>/dev/null &
        PORT_FORWARD_PIDS+=($!)
    fi
    
    # Grafana (if exists)
    local grafana_port="${GRAFANA_PORT:-3000}"
    if kubectl get svc grafana -n platform-observability &>/dev/null; then
        log_step "Port forwarding Grafana: localhost:$grafana_port"
        kubectl port-forward -n platform-observability svc/grafana "$grafana_port":3000 &>/dev/null &
        PORT_FORWARD_PIDS+=($!)
    fi
    
    sleep 2  # Let port forwards establish
    log_info "Port forwards active"
}

# ==========================
# URLS & ACCESS INFO
# ==========================

show_access_info() {
    log_section "Access Information"
    
    echo ""
    echo -e "${CYAN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo -e "${GREEN}🎉 Deployment Complete!${NC}"
    echo -e "${CYAN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo ""
    
    # ArgoCD
    if kubectl get svc argocd-server -n argocd &>/dev/null; then
        local argocd_port="${ARGOCD_PORT:-8080}"
        echo -e "${YELLOW}📦 ArgoCD Web UI:${NC}"
        echo -e "   ${CYAN}https://localhost:$argocd_port${NC}"
        echo -e "   Username: ${GREEN}admin${NC}"
        echo -e "   Password: ${GREEN}$(kubectl get secret argocd-initial-admin-secret -n argocd -o jsonpath="{.data.password}" 2>/dev/null | base64 -d || echo 'Run: kubectl get secret argocd-initial-admin-secret -n argocd -o jsonpath="{.data.password}" | base64 -d')${NC}"
        echo ""
    fi
    
    # LLM Router
    if kubectl get svc llm-router -n platform-ml &>/dev/null; then
        local llm_port="${LLM_ROUTER_PORT:-8081}"
        echo -e "${YELLOW}🤖 LLM Router API:${NC}"
        echo -e "   ${CYAN}http://localhost:$llm_port${NC}"
        echo -e "   Health:   ${CYAN}http://localhost:$llm_port/health${NC}"
        echo -e "   Backends: ${CYAN}http://localhost:$llm_port/backends${NC}"
        echo -e "   Stats:    ${CYAN}http://localhost:$llm_port/stats${NC}"
        echo ""
    fi
    
    # Grafana
    if kubectl get svc grafana -n platform-observability &>/dev/null; then
        local grafana_port="${GRAFANA_PORT:-3000}"
        echo -e "${YELLOW}📊 Grafana:${NC}"
        echo -e "   ${CYAN}http://localhost:$grafana_port${NC}"
        echo ""
    fi
    
    echo -e "${CYAN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo ""
    
    # Quick test commands
    echo -e "${YELLOW}🧪 Quick Test Commands:${NC}"
    echo ""
    echo -e "  ${GREEN}# Test LLM Router${NC}"
    echo -e "  curl http://localhost:${LLM_ROUTER_PORT:-8081}/backends | jq"
    echo ""
    echo -e "  ${GREEN}# Check pods${NC}"
    echo -e "  kubectl get pods -A"
    echo ""
    echo -e "  ${GREEN}# View logs${NC}"
    echo -e "  kubectl logs -f deploy/llm-router -n platform-ml"
    echo ""
    echo -e "${CYAN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo ""
    
    log_info "Press Ctrl+C to stop port forwards and exit"
}

# ==========================
# HELPER FUNCTIONS
# ==========================

prompt_yes_no() {
    local prompt_text=$1
    local default=${2:-y}
    
    if [ "$default" = "y" ]; then
        echo -ne "${BLUE}→${NC} $prompt_text [${GREEN}Y${NC}/n]: "
    else
        echo -ne "${BLUE}→${NC} $prompt_text [y/${RED}N${NC}]: "
    fi
    
    read -r answer
    
    if [ -z "$answer" ]; then
        answer=$default
    fi
    
    case "${answer,,}" in
        y|yes) return 0 ;;
        n|no) return 1 ;;
        *) return 1 ;;
    esac
}

# ==========================
# MAIN DEPLOYMENT
# ==========================

main() {
    clear
    
    echo -e "${MAGENTA}"
    echo "╔════════════════════════════════════════════════════════════════╗"
    echo "║                                                                ║"
    echo "║        AIOps Platform - Full Automated Deployment             ║"
    echo "║                                                                ║"
    echo "║  This script will deploy the entire platform in one go        ║"
    echo "║                                                                ║"
    echo "╚════════════════════════════════════════════════════════════════╝"
    echo -e "${NC}"
    echo ""
    
    local start_time=$(date +%s)
    
    # Load configuration
    load_config
    
    # Check dependencies
    check_dependencies
    echo ""
    
    # Confirm deployment
    if ! prompt_yes_no "Start full deployment?" "y"; then
        log_warn "Deployment cancelled"
        exit 0
    fi
    echo ""
    
    # Deploy steps
    deploy_infrastructure
    echo ""
    
    deploy_ollama
    echo ""
    
    if prompt_yes_no "Build and push Docker images?" "y"; then
        build_and_push_images
    else
        log_warn "Skipping image build (using existing images)"
    fi
    echo ""
    
    deploy_components
    echo ""
    
    wait_for_pods
    echo ""
    
    show_pod_status
    
    setup_port_forwards
    echo ""
    
    local end_time=$(date +%s)
    local duration=$((end_time - start_time))
    
    echo ""
    log_info "Deployment completed in ${duration}s"
    echo ""
    
    show_access_info
    
    # Keep running for port forwards
    if [ "${AUTO_PORT_FORWARD:-true}" = "true" ]; then
        while true; do
            sleep 1
        done
    fi
}

main "$@"
