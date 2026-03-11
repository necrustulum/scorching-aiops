#!/usr/bin/env bash
# =============================================================================
# Universal Build & Push Script
# Supports both GitHub Container Registry (ghcr.io) and GitVerse (gitverse.ru)
# =============================================================================

set -euo pipefail

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

log_info() { echo -e "${GREEN}[✓]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[!]${NC} $1"; }
log_error() { echo -e "${RED}[✗]${NC} $1"; }
log_step() { echo -e "${BLUE}[→]${NC} $1"; }

# ==========================
# CONFIGURATION
# ==========================

# GitHub settings
GITHUB_USERNAME="${GITHUB_USERNAME:-necrustulum}"
GITHUB_REGISTRY="ghcr.io"

# GitVerse settings
GITVERSE_USERNAME="${GITVERSE_USERNAME:-necrustulum}"
GITVERSE_REGISTRY="gitverse.ru"

# Version/tag
VERSION="${VERSION:-latest}"

# Which registries to push to (both, github, gitverse)
PUSH_TARGET="${PUSH_TARGET:-both}"

# AUTO_PUSH: set to y/1 to push without interactive prompt (used by deploy-all.sh)
# When set to n/0/empty the script will ask interactively after building.
AUTO_PUSH="${AUTO_PUSH:-}"

# Components to build
# Format: "build-context-path:image-name"
COMPONENTS=(
    # ── Core ML agents ────────────────────────────────────────────────────────
    "services/causal-ai-correlator:causal-ai-correlator"
    "services/business-impact-predictor:business-impact-predictor"
    "services/neuro-symbolic-reasoner:neuro-symbolic-reasoner"
    "apps/agent/governance-agent:governance-agent"
    "apps/agent/llm-router:llm-router"
    "apps/agent/security-agent:security-agent"
    # ── Platform services ─────────────────────────────────────────────────────
    "services/aiops-orchestrator:aiops-orchestrator"
    "services/remediation-controller:remediation-controller"
    "services/alert-suppression-service:alert-suppression-service"
    "services/model-maintenance-service:model-maintenance-service"
    # ── WebUI ─────────────────────────────────────────────────────────────────
    "apps/webui/backend:webui-backend"
    "apps/webui/frontend:webui-frontend"
)

# Kind cluster name (used for kind load docker-image)
CLUSTER_NAME="${CLUSTER_NAME:-aiops-platform}"

# ==========================
# FUNCTIONS
# ==========================

check_dependencies() {
    log_step "Checking dependencies..."
    
    if ! command -v docker &> /dev/null; then
        log_error "Docker not found! Install Docker first."
        exit 1
    fi
    
    log_info "Docker found: $(docker --version)"
    
    if ! command -v kind &> /dev/null; then
        log_warn "kind not found — images will be built but NOT loaded into cluster."
        log_warn "Install kind: https://kind.sigs.k8s.io/docs/user/quick-start/#installation"
    fi
}

# Load a docker image into the local kind cluster (makes it available without a registry).
kind_load() {
    local image="$1"
    
    if ! command -v kind &> /dev/null; then
        log_warn "kind not installed — skipping kind load for ${image}"
        return 0
    fi
    
    if ! kind get clusters 2>/dev/null | grep -qx "${CLUSTER_NAME}"; then
        log_warn "Kind cluster '${CLUSTER_NAME}' not found — skipping kind load for ${image}"
        log_warn "Run './apps/webui/aiops.sh init' first to create the cluster."
        return 0
    fi
    
    log_step "kind load ${image} → ${CLUSTER_NAME}"
    kind load docker-image "${image}" --name "${CLUSTER_NAME}"
    log_info "✓ Loaded into kind cluster '${CLUSTER_NAME}'"
}

login_registries() {
    log_step "Logging in to registries..."
    
    case $PUSH_TARGET in
        both|github)
            if [ -z "${GITHUB_TOKEN:-}" ]; then
                log_warn "GITHUB_TOKEN not set, trying interactive login to GitHub..."
                if ! docker login ${GITHUB_REGISTRY}; then
                    log_error "GitHub login failed!"
                    exit 1
                fi
            else
                log_info "Logging in to GitHub Container Registry..."
                if echo "${GITHUB_TOKEN}" | docker login ${GITHUB_REGISTRY} -u ${GITHUB_USERNAME} --password-stdin; then
                    log_info "✓ Logged in to GitHub"
                else
                    log_error "GitHub login failed! Check your GITHUB_TOKEN"
                    exit 1
                fi
            fi
            ;;
    esac
    
    case $PUSH_TARGET in
        both|gitverse)
            log_info "Logging in to GitVerse..."
            # GitVerse uses standard docker login
            if [ -z "${GITVERSE_TOKEN:-}" ]; then
                log_warn "GITVERSE_TOKEN not set, using interactive login..."
                if ! docker login ${GITVERSE_REGISTRY} -u ${GITVERSE_USERNAME}; then
                    log_error "GitVerse login failed!"
                    exit 1
                fi
            else
                # Trim whitespace from token (in case .env has trailing newlines)
                local token
                token=$(echo "${GITVERSE_TOKEN}" | tr -d '[:space:]')
                
                if echo "${token}" | docker login ${GITVERSE_REGISTRY} -u ${GITVERSE_USERNAME} --password-stdin; then
                    log_info "✓ Logged in to GitVerse"
                else
                    log_error "GitVerse login failed!"
                    log_error "Token found but authentication failed. Possible causes:"
                    log_error "  1. Token doesn't have 'write:packages' permission"
                    log_error "  2. Token is expired or revoked"
                    log_error "  3. Username mismatch"
                    log_error ""
                    log_error "Current config:"
                    log_error "  Username: ${GITVERSE_USERNAME}"
                    log_error "  Token (first 10 chars): ${token:0:10}..."
                    log_error ""
                    log_error "To fix: Create new token at https://gitverse.ru"
                    log_error "  Settings → Управление Токенами"
                    log_error "  Make sure to check: ☑ Чтение ☑ Запись"
                    exit 1
                fi
            fi
            ;;
    esac
}

build_image() {
    local path=$1
    local name=$2
    
    log_step "Building ${name}..."
    
    if [ ! -d "$path" ]; then
        log_warn "Directory $path not found — skipping ${name}"
        return 0
    fi
    
    # Build with both tags simultaneously
    local tags=""
    
    case $PUSH_TARGET in
        both)
            tags="-t ${GITHUB_REGISTRY}/${GITHUB_USERNAME}/${name}:${VERSION} \
                  -t ${GITVERSE_REGISTRY}/${GITVERSE_USERNAME}/${name}:${VERSION}"
            ;;
        github)
            tags="-t ${GITHUB_REGISTRY}/${GITHUB_USERNAME}/${name}:${VERSION}"
            ;;
        gitverse)
            tags="-t ${GITVERSE_REGISTRY}/${GITVERSE_USERNAME}/${name}:${VERSION}"
            ;;
    esac
    
    docker build $tags "$path"
    log_info "✓ Built ${name}"
    
    # Always kind-load the GitHub-tagged image so the cluster can pull it
    # without a registry (imagePullPolicy: IfNotPresent will use the local copy)
    local primary_image="${GITHUB_REGISTRY}/${GITHUB_USERNAME}/${name}:${VERSION}"
    kind_load "${primary_image}"
}

push_image() {
    local name=$1
    
    log_step "Pushing ${name}..."
    
    case $PUSH_TARGET in
        both)
            log_info "Pushing to GitHub..."
            docker push ${GITHUB_REGISTRY}/${GITHUB_USERNAME}/${name}:${VERSION}
            log_info "✓ Pushed to GitHub"
            
            log_info "Pushing to GitVerse..."
            docker push ${GITVERSE_REGISTRY}/${GITVERSE_USERNAME}/${name}:${VERSION}
            log_info "✓ Pushed to GitVerse"
            ;;
        github)
            docker push ${GITHUB_REGISTRY}/${GITHUB_USERNAME}/${name}:${VERSION}
            log_info "✓ Pushed to GitHub"
            ;;
        gitverse)
            docker push ${GITVERSE_REGISTRY}/${GITVERSE_USERNAME}/${name}:${VERSION}
            log_info "✓ Pushed to GitVerse"
            ;;
    esac
}

update_manifests() {
    log_step "Updating Kubernetes manifests..."
    
    case $PUSH_TARGET in
        github)
            log_info "Updating manifests for GitHub registry..."
            find . -name "deployment.yaml" -type f -exec \
                sed -i.bak "s|image: .*\/\(.*\):.*|image: ${GITHUB_REGISTRY}/${GITHUB_USERNAME}/\1:${VERSION}|g" {} \;
            ;;
        gitverse)
            log_info "Updating manifests for GitVerse registry..."
            find . -name "deployment.yaml" -type f -exec \
                sed -i.bak "s|image: .*\/\(.*\):.*|image: ${GITVERSE_REGISTRY}/${GITVERSE_USERNAME}/\1:${VERSION}|g" {} \;
            ;;
        both)
            log_warn "Using 'both' mode - manifests will use GitHub registry by default"
            log_warn "To use GitVerse, set PUSH_TARGET=gitverse and run again"
            find . -name "deployment.yaml" -type f -exec \
                sed -i.bak "s|image: .*\/\(.*\):.*|image: ${GITHUB_REGISTRY}/${GITHUB_USERNAME}/\1:${VERSION}|g" {} \;
            ;;
    esac
    
    # Cleanup backup files
    find . -name "*.bak" -delete
    
    log_info "✓ Manifests updated"
}

# ==========================
# MAIN SCRIPT
# ==========================

main() {
    echo ""
    log_info "==================================="
    log_info "  AIOps Components Build & Push"
    log_info "==================================="
    echo ""
    log_info "Configuration:"
    log_info "  GitHub User:   ${GITHUB_USERNAME}"
    log_info "  GitVerse User: ${GITVERSE_USERNAME}"
    log_info "  Version:       ${VERSION}"
    log_info "  Push Target:   ${PUSH_TARGET}"
    echo ""
    
    check_dependencies
    
    echo ""
    log_info "=== BUILDING IMAGES ==="
    log_info "(Registry login will only be prompted if you choose to push)"
    echo ""
    
    for component in "${COMPONENTS[@]}"; do
        # Skip comment-only entries (lines starting with #)
        [[ "$component" == \#* ]] && continue
        IFS=':' read -r path name <<< "$component"
        build_image "$path" "$name" || {
            log_error "Build failed for $name"
            exit 1
        }
        echo ""
    done
    
    log_info "=== BUILD COMPLETE ==="
    echo ""
    
    # Determine whether to push — respect AUTO_PUSH env var for non-interactive use
    local do_push="${AUTO_PUSH:-}"
    if [[ -z "${do_push}" ]]; then
        read -t 60 -p "Push images to registry? [y/N]: " -n 1 -r do_push || do_push="n"
        echo
    fi
    
    if [[ "${do_push}" =~ ^[Yy1]$ ]]; then
        login_registries
        
        log_info "=== PUSHING IMAGES ==="
        echo ""
        
        for component in "${COMPONENTS[@]}"; do
            # Skip comment-only lines (lines starting with #)
            [[ "$component" == \#* ]] && continue
            IFS=':' read -r path name <<< "$component"
            # Skip components that were not built (directory missing)
            [[ ! -d "$path" ]] && continue
            push_image "$name" || {
                log_error "Push failed for $name"
                exit 1
            }
            echo ""
        done
        
        log_info "=== PUSH COMPLETE ==="
        echo ""
        
        # Ask to update manifests (only in interactive mode)
        if [[ -z "${AUTO_PUSH:-}" ]]; then
            read -t 30 -p "Update deployment manifests with new image paths? [y/N]: " -n 1 -r
            echo
            if [[ $REPLY =~ ^[Yy]$ ]]; then
                update_manifests
            fi
        fi
    else
        log_info "Skipping push — images are kind-loaded into '${CLUSTER_NAME}' and ready to use"
    fi
    
    echo ""
    log_info "✓ All done!"
    echo ""
    log_info "Images available at:"
    
    case $PUSH_TARGET in
        both)
            log_info "  GitHub:   ${GITHUB_REGISTRY}/${GITHUB_USERNAME}/<component>:${VERSION}"
            log_info "  GitVerse: ${GITVERSE_REGISTRY}/${GITVERSE_USERNAME}/<component>:${VERSION}"
            ;;
        github)
            log_info "  GitHub:   ${GITHUB_REGISTRY}/${GITHUB_USERNAME}/<component>:${VERSION}"
            ;;
        gitverse)
            log_info "  GitVerse: ${GITVERSE_REGISTRY}/${GITVERSE_USERNAME}/<component>:${VERSION}"
            ;;
    esac
    
    echo ""
    log_info "Next steps:"
    log_info "1. Deploy to Kubernetes: kubectl apply -f <component>/deployment.yaml"
    log_info "2. Check status: kubectl get pods -n platform-ml"
    log_info "3. View logs: kubectl logs -f deploy/<component> -n platform-ml"
    echo ""
}

# Run
main "$@"

