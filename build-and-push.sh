#!/usr/bin/env bash
# =============================================================================
# Build & Load — Idempotent, with retries and disk protection
# =============================================================================
set -euo pipefail

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
BLUE='\033[0;34m'; NC='\033[0m'

log_info() { echo -e "${GREEN}[✓]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[!]${NC} $1"; }
log_error() { echo -e "${RED}[✗]${NC} $1"; }
log_step() { echo -e "${BLUE}[→]${NC} $1"; }

SCRIPT_DIR="$(cd "$(dirname "$(realpath "${BASH_SOURCE[0]}")")" && pwd)"

GITHUB_USERNAME="${GITHUB_USERNAME:-necrustulum}"
GITVERSE_USERNAME="${GITVERSE_USERNAME:-necrustulum}"
VERSION="${VERSION:-latest}"
CLUSTER_NAME="${CLUSTER_NAME:-aiops-platform}"
AUTO_PUSH="${AUTO_PUSH:-n}"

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

HASH_DIR="${HOME}/.cache/aiops-platform/build-hashes"
mkdir -p "$HASH_DIR"

# ─── Helpers ───────────────────────────────────────────────────────────────

source_hash() {
    local path="$1"
    find "$path" -type f \( -name "*.py" -o -name "*.go" -o -name "*.ts" -o -name "*.tsx" \
        -o -name "*.js" -o -name "*.json" -o -name "*.yaml" -o -name "*.yml" \
        -o -name "Dockerfile" -o -name "requirements.txt" -o -name "go.mod" \
        -o -name "go.sum" -o -name "package.json" -o -name "pnpm-lock.yaml" \) \
        -not -path "*/node_modules/*" -not -path "*/.next/*" \
        2>/dev/null | sort | xargs md5sum 2>/dev/null | md5sum | cut -d' ' -f1
}

image_tag() { echo "ghcr.io/${GITHUB_USERNAME}/$1:${VERSION}"; }

image_exists() { docker image inspect "$1" &>/dev/null 2>&1; }

kind_alive() {
    command -v kind &>/dev/null && kind get clusters 2>/dev/null | grep -qxF "${CLUSTER_NAME}"
}

# Check Docker daemon health — restart if broken
ensure_docker() {
    if docker info &>/dev/null; then
        return 0
    fi
    log_warn "Docker not responding — restarting..."
    sudo service docker restart 2>/dev/null || sudo systemctl restart docker 2>/dev/null || true
    sleep 5
    if docker info &>/dev/null; then
        log_info "Docker recovered"
        return 0
    fi
    log_error "Docker daemon dead. Run: sudo service docker restart"
    return 1
}

# Check free disk space (MB)
free_disk_mb() {
    df --output=avail -BM / 2>/dev/null | tail -1 | tr -dc '0-9'
}


# Configure Docker Hub mirror (GitVerse — works in Russia)
configure_mirror() {
    local daemon_json="/etc/docker/daemon.json"
    if [[ -f "$daemon_json" ]] && grep -q "dh-mirror.gitverse.ru" "$daemon_json" 2>/dev/null; then
        return 0
    fi
    log_info "Adding Docker Hub mirror (dh-mirror.gitverse.ru)..."
    if [[ -f "$daemon_json" ]] && command -v python3 &>/dev/null; then
        sudo python3 -c "
import json
with open('$daemon_json') as f:
    cfg = json.load(f)
m = cfg.get('registry-mirrors', [])
if 'https://dh-mirror.gitverse.ru' not in m:
    m.insert(0, 'https://dh-mirror.gitverse.ru')
    cfg['registry-mirrors'] = m
    with open('$daemon_json', 'w') as f:
        json.dump(cfg, f, indent=2)
" 2>/dev/null || return 0
    elif [[ ! -f "$daemon_json" ]]; then
        echo '{"registry-mirrors":["https://dh-mirror.gitverse.ru"]}' | sudo tee "$daemon_json" > /dev/null
    fi
    sudo systemctl reload docker 2>/dev/null || sudo service docker reload 2>/dev/null || true
}

# ─── Build with retries ───────────────────────────────────────────────────

build_image() {
    local path="$1" name="$2"
    local tag; tag=$(image_tag "$name")

    [[ ! -d "$path" ]] && { log_warn "Dir $path missing — skip $name"; return 0; }

    # Skip if unchanged
    local current_hash; current_hash=$(source_hash "$path")
    local stored_hash=""; [[ -f "${HASH_DIR}/${name}" ]] && stored_hash=$(cat "${HASH_DIR}/${name}")
    if image_exists "$tag" && [[ "$current_hash" == "$stored_hash" ]]; then
        log_info "⏭ ${name} — unchanged"
        return 0
    fi

    # Check disk space (need at least 2GB free)
    local free; free=$(free_disk_mb)
    if [[ "${free:-0}" -lt 2000 ]]; then
        log_warn "Low disk (${free}MB free) — cleaning before build..."
        docker builder prune -f --keep-storage 2GB 2>/dev/null || true
        docker image prune -f 2>/dev/null || true
    fi

    # Build with retries (handles network flakes + Docker restarts)
    local attempt max_attempts=3
    for attempt in $(seq 1 $max_attempts); do
        ensure_docker || return 1

        log_step "Building ${name} (attempt ${attempt}/${max_attempts})..."
        if docker build -t "$tag" "$path" 2>&1; then
            log_info "✓ Built ${name}"
            echo "$current_hash" > "${HASH_DIR}/${name}"
            docker tag "$tag" "gitverse.ru/${GITVERSE_USERNAME}/${name}:${VERSION}" 2>/dev/null || true

            # Load into Kind
            if kind_alive; then
                kind load docker-image "$tag" --name "${CLUSTER_NAME}" 2>/dev/null || \
                    log_warn "kind load skipped for ${name}"
            fi
            return 0
        fi

        log_warn "Build failed for ${name} (attempt ${attempt}/${max_attempts})"
        if [[ $attempt -lt $max_attempts ]]; then
            log_info "Waiting 10s before retry (Docker may need to recover)..."
            sleep 10
            # Clean up partial build artifacts
            docker builder prune -f --keep-storage 3GB 2>/dev/null || true
        fi
    done

    log_error "Build failed for ${name} after ${max_attempts} attempts"
    return 1
}

# ─── Main ──────────────────────────────────────────────────────────────────

main() {
    cd "$SCRIPT_DIR"

    echo ""
    log_info "==================================="
    log_info "  AIOps Components Build"
    log_info "==================================="
    echo ""

    ensure_docker || exit 1
    configure_mirror
    log_info "Docker: $(docker --version 2>&1 | head -1)"

    local free; free=$(free_disk_mb)
    log_info "Disk free: ${free}MB"
    if [[ "${free:-0}" -lt 5000 ]]; then
        log_warn "Less than 5GB free — cleaning Docker first..."
        docker system prune -f --volumes 2>/dev/null || true
        docker builder prune -f --keep-storage 2GB 2>/dev/null || true
        free=$(free_disk_mb)
        log_info "Disk free after cleanup: ${free}MB"
    fi
    echo ""

    log_info "=== BUILDING IMAGES ==="
    echo ""

    local built=0 skipped=0 failed=0 failed_names=""

    for component in "${COMPONENTS[@]}"; do
        [[ "$component" == \#* ]] && continue
        IFS=':' read -r path name <<< "$component"
        if build_image "$path" "$name"; then
            built=$((built + 1))
        else
            failed=$((failed + 1))
            failed_names="${failed_names} ${name}"
        fi
        echo ""
    done

    # Post-build cleanup — prevent disk bloat
    log_info "Post-build cleanup..."
    docker builder prune -f --keep-storage 3GB 2>/dev/null || true
    docker image prune -f 2>/dev/null || true

    echo ""
    log_info "=== BUILD COMPLETE ==="
    log_info "  Success: ${built}, Failed: ${failed}"
    if [[ $failed -gt 0 ]]; then
        log_warn "  Failed:${failed_names}"
    fi

    # Push only if explicitly requested with token
    if [[ "${AUTO_PUSH}" =~ ^[Yy1]$ ]] && [[ -n "${GITHUB_TOKEN:-}" ]]; then
        log_info "=== PUSHING ==="
        echo "${GITHUB_TOKEN}" | docker login ghcr.io -u "${GITHUB_USERNAME}" --password-stdin 2>/dev/null || true
        for component in "${COMPONENTS[@]}"; do
            [[ "$component" == \#* ]] && continue
            IFS=':' read -r _ name <<< "$component"
            local tag; tag=$(image_tag "$name")
            image_exists "$tag" && docker push "$tag" 2>/dev/null && log_info "↑ ${name}" || true
        done
    else
        log_info "Local-only mode — no registry push"
    fi

    echo ""
    log_info "✓ All done!"
    echo ""

    [[ $failed -gt 0 ]] && return 1 || return 0
}

main "$@"
