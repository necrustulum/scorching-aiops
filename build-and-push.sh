#!/usr/bin/env bash
# =============================================================================
# Build & Load — Builds microservice images and loads into Kind
# Optimized: skips unchanged images, cleans cache, no registry spam
# =============================================================================
set -euo pipefail

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
BLUE='\033[0;34m'; NC='\033[0m'

log_info() { echo -e "${GREEN}[✓]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[!]${NC} $1"; }
log_error() { echo -e "${RED}[✗]${NC} $1"; }
log_step() { echo -e "${BLUE}[→]${NC} $1"; }

SCRIPT_DIR="$(cd "$(dirname "$(realpath "${BASH_SOURCE[0]}")")" && pwd)"

# ─── Configuration ─────────────────────────────────────────────────────────

GITHUB_USERNAME="${GITHUB_USERNAME:-necrustulum}"
GITVERSE_USERNAME="${GITVERSE_USERNAME:-necrustulum}"
VERSION="${VERSION:-latest}"
CLUSTER_NAME="${CLUSTER_NAME:-aiops-platform}"
AUTO_PUSH="${AUTO_PUSH:-n}"

# Components: "path:name"
COMPONENTS=(
    "services/causal-ai-correlator:causal-ai-correlator"
    "services/business-impact-predictor:business-impact-predictor"
    "services/neuro-symbolic-reasoner:neuro-symbolic-reasoner"
    "apps/agent/governance-agent:governance-agent"
    "apps/agent/llm-router:llm-router"
    "apps/agent/security-agent:security-agent"
    "services/aiops-orchestrator:aiops-orchestrator"
    "services/remediation-controller:remediation-controller"
    "services/alert-suppression-service:alert-suppression-service"
    "services/model-maintenance-service:model-maintenance-service"
    "apps/webui/backend:webui-backend"
    "apps/webui/frontend:webui-frontend"
)

# ─── Helpers ───────────────────────────────────────────────────────────────

# Compute hash of source directory (Dockerfile + source files)
source_hash() {
    local path="$1"
    find "$path" -type f \( -name "*.py" -o -name "*.go" -o -name "*.ts" -o -name "*.tsx" \
        -o -name "*.js" -o -name "*.json" -o -name "*.yaml" -o -name "*.yml" \
        -o -name "Dockerfile" -o -name "requirements.txt" -o -name "go.mod" \
        -o -name "go.sum" -o -name "package.json" -o -name "pnpm-lock.yaml" \) \
        -not -path "*/node_modules/*" -not -path "*/.next/*" \
        2>/dev/null | sort | xargs md5sum 2>/dev/null | md5sum | cut -d' ' -f1
}

image_tag() {
    local name="$1"
    echo "ghcr.io/${GITHUB_USERNAME}/${name}:${VERSION}"
}

image_exists() {
    docker image inspect "$1" &>/dev/null
}

kind_cluster_exists() {
    command -v kind &>/dev/null && kind get clusters 2>/dev/null | grep -qxF "${CLUSTER_NAME}"
}

# ─── Build ─────────────────────────────────────────────────────────────────

build_image() {
    local path="$1" name="$2"
    local tag
    tag=$(image_tag "$name")

    if [[ ! -d "$path" ]]; then
        log_warn "Directory $path not found — skipping ${name}"
        return 0
    fi

    # Check if image exists AND source hasn't changed
    local hash_file="${HOME}/.cache/aiops-platform/build-hashes/${name}"
    mkdir -p "$(dirname "$hash_file")"
    local current_hash
    current_hash=$(source_hash "$path")
    local stored_hash=""
    [[ -f "$hash_file" ]] && stored_hash=$(cat "$hash_file")

    if image_exists "$tag" && [[ "$current_hash" == "$stored_hash" ]]; then
        log_info "⏭ ${name} — unchanged, skipping build"
        return 0
    fi

    log_step "Building ${name}..."

    # Build with single tag (no registry spam when not pushing)
    if docker build -t "$tag" "$path" 2>&1; then
        log_info "✓ Built ${name}"
        echo "$current_hash" > "$hash_file"

        # Also tag for gitverse if needed later
        docker tag "$tag" "gitverse.ru/${GITVERSE_USERNAME}/${name}:${VERSION}" 2>/dev/null || true

        # Load into Kind if cluster exists
        if kind_cluster_exists; then
            log_step "kind load ${name} → ${CLUSTER_NAME}"
            kind load docker-image "$tag" --name "${CLUSTER_NAME}" 2>/dev/null || \
                log_warn "kind load failed for ${name}"
        fi
    else
        log_error "Build failed for ${name}"
        return 1
    fi
}

# ─── Main ──────────────────────────────────────────────────────────────────

main() {
    cd "$SCRIPT_DIR"

    echo ""
    log_info "==================================="
    log_info "  AIOps Components Build"
    log_info "==================================="
    echo ""
    log_info "Configuration:"
    log_info "  Version:  ${VERSION}"
    log_info "  Cluster:  ${CLUSTER_NAME}"
    log_info "  Push:     ${AUTO_PUSH}"
    echo ""

    if ! command -v docker &>/dev/null; then
        log_error "Docker not found!"
        exit 1
    fi
    log_info "Docker: $(docker --version 2>&1 | head -1)"
    echo ""

    log_info "=== BUILDING IMAGES ==="
    echo ""

    local built=0 skipped=0 failed=0

    for component in "${COMPONENTS[@]}"; do
        [[ "$component" == \#* ]] && continue
        IFS=':' read -r path name <<< "$component"
        if build_image "$path" "$name"; then
            built=$((built + 1))
        else
            failed=$((failed + 1))
            log_warn "Failed to build ${name} — continuing with others"
        fi
        echo ""
    done

    log_info "=== BUILD COMPLETE ==="
    log_info "  Built/Updated: ${built}, Failed: ${failed}"
    echo ""

    # Clean build cache to save disk space (keeps last used layers)
    local cache_size
    cache_size=$(docker system df --format '{{.Size}}' 2>/dev/null | tail -1 || echo "unknown")
    log_info "Cleaning Docker build cache (current: ${cache_size})..."
    docker builder prune -f --keep-storage 5GB 2>/dev/null || true
    docker image prune -f 2>/dev/null || true

    # Push only if explicitly requested
    if [[ "${AUTO_PUSH}" =~ ^[Yy1]$ ]] && [[ -n "${GITHUB_TOKEN:-}" ]]; then
        log_info "=== PUSHING IMAGES ==="
        echo "${GITHUB_TOKEN}" | docker login ghcr.io -u "${GITHUB_USERNAME}" --password-stdin 2>/dev/null || true
        for component in "${COMPONENTS[@]}"; do
            [[ "$component" == \#* ]] && continue
            IFS=':' read -r path name <<< "$component"
            local tag; tag=$(image_tag "$name")
            image_exists "$tag" && docker push "$tag" 2>/dev/null && log_info "✓ Pushed ${name}" || true
        done
    else
        log_info "Local-only mode — no registry push"
    fi

    echo ""
    log_info "✓ All done!"
    echo ""
}

main "$@"
