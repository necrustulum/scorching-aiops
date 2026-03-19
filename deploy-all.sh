#!/usr/bin/env bash
# =============================================================================
# Deploy All — Full Platform Deployment with Resume + Health Checks
# Usage: ./deploy-all.sh           # resume or start fresh
#        ./deploy-all.sh --fresh   # destroy and start from scratch
#        ./deploy-all.sh --status  # show deployment progress
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$(realpath "${BASH_SOURCE[0]}")")" && pwd)"
AIOPS_SH="${SCRIPT_DIR}/apps/webui/aiops.sh"
BUILD_SH="${SCRIPT_DIR}/build-and-push.sh"
ENV_FILE="${SCRIPT_DIR}/.env"

STATE_DIR="${HOME}/.cache/aiops-platform"
STATE_FILE="${STATE_DIR}/deploy-state"
mkdir -p "${STATE_DIR}"

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
BLUE='\033[0;34m'; CYAN='\033[0;36m'; NC='\033[0m'

log_info()    { echo -e "${GREEN}[✓]${NC} $1"; }
log_warn()    { echo -e "${YELLOW}[!]${NC} $1"; }
log_error()   { echo -e "${RED}[✗]${NC} $1"; }
log_section() { printf "\n${BLUE}════════════════════════════════════════${NC}\n"; echo -e "${BLUE}  $1${NC}"; printf "${BLUE}════════════════════════════════════════${NC}\n\n"; }

# ─── State Management ──────────────────────────────────────────────────────

STEPS=("init" "build" "deploy")

get_completed_step() { cat "${STATE_FILE}" 2>/dev/null || echo ""; }
mark_step_done() { echo "$1" > "${STATE_FILE}"; }
clear_state() { rm -f "${STATE_FILE}" "${STATE_DIR}/init-substeps"; }

step_index() {
    for i in "${!STEPS[@]}"; do
        [[ "${STEPS[$i]}" == "$1" ]] && echo "$i" && return
    done
    echo "-1"
}

is_step_done() {
    local completed; completed=$(get_completed_step)
    [[ -z "$completed" ]] && return 1
    [[ "$(step_index "$1")" -le "$(step_index "$completed")" ]]
}

show_status() {
    local completed; completed=$(get_completed_step)
    echo ""
    echo -e "${CYAN}Deployment Progress:${NC}"
    for step in "${STEPS[@]}"; do
        if is_step_done "$step"; then
            echo -e "  ${GREEN}✔${NC} ${step}"
        elif [[ -z "$completed" ]] || [[ "$(step_index "$step")" -eq $(($(step_index "$completed") + 1)) ]]; then
            echo -e "  ${YELLOW}→${NC} ${step}  (next)"
        else
            echo -e "  ○ ${step}"
        fi
    done
    if [[ -f "${STATE_DIR}/init-substeps" ]] && ! is_step_done "init"; then
        echo -e "\n  ${CYAN}Init sub-steps completed:${NC}"
        while IFS= read -r sub; do echo -e "    ${GREEN}✔${NC} ${sub}"; done < "${STATE_DIR}/init-substeps"
    fi
    echo ""
}

# ─── Health Checks ─────────────────────────────────────────────────────────

cluster_is_alive() {
    kind get clusters 2>/dev/null | grep -qxF "${CLUSTER_NAME:-aiops-platform}" && \
    kubectl cluster-info --context "kind-${CLUSTER_NAME:-aiops-platform}" &>/dev/null
}

images_are_built() {
    local required=(webui-backend webui-frontend aiops-orchestrator remediation-controller causal-ai-correlator)
    local ghuser="${GITHUB_USER:-necrustulum}"
    for img in "${required[@]}"; do
        if ! docker image inspect "ghcr.io/${ghuser}/${img}:latest" &>/dev/null; then
            return 1
        fi
    done
    return 0
}

images_in_kind() {
    docker exec "${CLUSTER_NAME:-aiops-platform}-control-plane" crictl images 2>/dev/null | grep -q "webui-backend"
}

load_images_to_kind() {
    local ghuser="${GITHUB_USER:-necrustulum}"
    local components=(
        causal-ai-correlator business-impact-predictor neuro-symbolic-reasoner
        governance-agent llm-router security-agent aiops-orchestrator
        remediation-controller alert-suppression-service model-maintenance-service
        webui-backend webui-frontend
    )
    log_info "Loading images into Kind cluster..."
    for comp in "${components[@]}"; do
        local img="ghcr.io/${ghuser}/${comp}:latest"
        if docker image inspect "$img" &>/dev/null; then
            kind load docker-image "$img" --name "${CLUSTER_NAME:-aiops-platform}" 2>/dev/null && \
                echo -e "  ${GREEN}✓${NC} ${comp}" || \
                echo -e "  ${YELLOW}⚠${NC} ${comp} (skip)"
        fi
    done
}

# ─── Arguments ─────────────────────────────────────────────────────────────

MODE="auto"
for arg in "$@"; do
    case "$arg" in
        --fresh|--clean|--restart) MODE="fresh" ;;
        --status) show_status; exit 0 ;;
        --help|-h)
            cat <<HELPEOF
Usage: ./deploy-all.sh [OPTIONS]

Options:
    (no args)       Resume from last checkpoint
    --fresh         Destroy cluster and start from scratch
    --status        Show deployment progress
    --help          Show this help

State: ${STATE_FILE}

Re-run after crash/timeout to resume automatically.
After wsl --shutdown, re-run — cluster will be recreated.
HELPEOF
            exit 0 ;;
    esac
done

trap 'echo ""; log_warn "Interrupted! State saved. Re-run ./deploy-all.sh to resume."; exit 130' INT TERM

# ─── Load .env (optional) ─────────────────────────────────────────────────

if [[ -f "${ENV_FILE}" ]]; then
    log_info "Loading .env..."
    set -o allexport; source "${ENV_FILE}"; set +o allexport
fi

# Source GITHUB_USER from .env or default
export GITHUB_USER="${GITHUB_USER:-necrustulum}"
export GITVERSE_USER="${GITVERSE_USER:-necrustulum}"
export AUTO_PUSH="${AUTO_PUSH:-n}"

for f in "${AIOPS_SH}" "${BUILD_SH}"; do
    [[ ! -f "$f" ]] && { log_error "Not found: $f"; exit 1; }
done
chmod +x "${AIOPS_SH}" "${BUILD_SH}" 2>/dev/null || true

# ─── Fresh mode ───────────────────────────────────────────────────────────

if [[ "$MODE" == "fresh" ]]; then
    log_section "🔄 Fresh deployment — destroying old cluster"
    "${AIOPS_SH}" destroy 2>/dev/null || true
    clear_state
    log_info "State cleared. Starting from scratch."
fi

# ─── HEALTH CHECK: Invalidate stale state ─────────────────────────────────

if is_step_done "init" && ! cluster_is_alive; then
    log_warn "Cluster not running (wsl --shutdown?). Resetting init state."
    rm -f "${STATE_DIR}/init-substeps"
    # Keep build state if images exist locally
    if images_are_built; then
        echo "" > "${STATE_FILE}"  # Clear only init, build will re-check
        log_info "Docker images still cached — only init needs to re-run"
    else
        clear_state
    fi
fi

if is_step_done "build" && ! images_are_built; then
    log_warn "Some images missing. Re-running build."
    echo "init" > "${STATE_FILE}"  # Reset to after init
fi

# ─── Resume info ──────────────────────────────────────────────────────────

COMPLETED=$(get_completed_step)
if [[ -n "$COMPLETED" && "$MODE" != "fresh" ]]; then
    log_section "📋 Resuming deployment (last completed: ${COMPLETED})"
    show_status
fi

# ─── STEP 1: Infrastructure ───────────────────────────────────────────────

if ! is_step_done "init"; then
    log_section "Step 1/3 ─ Infrastructure (kind + kafka + argocd + clickhouse + neo4j + observability)"
    "${AIOPS_SH}" init
    mark_step_done "init"
else
    log_info "Step 1/3 (init) already completed — skipping"
fi

# ─── STEP 2: Build & load images ─────────────────────────────────────────

if ! is_step_done "build"; then
    log_section "Step 2/3 ─ Build images & load into kind"
    [[ -z "${GITHUB_TOKEN:-}" ]] && log_warn "GITHUB_TOKEN not set — kind-load only"

    # Build with retries for flaky networks
    local_build_ok=true
    "${BUILD_SH}" || local_build_ok=false

    # Verify critical images were built
    if ! images_are_built; then
        log_warn "Some images failed to build (network issue?). Retrying failed ones..."
        sleep 5
        "${BUILD_SH}" || true  # Second attempt
    fi

    if images_are_built; then
        # Load into Kind if cluster exists and images not yet loaded
        if cluster_is_alive && ! images_in_kind; then
            load_images_to_kind
        fi
        mark_step_done "build"
    else
        log_error "Critical images missing. Fix network and re-run ./deploy-all.sh"
        log_error "Failed images will be retried on next run."
        exit 1
    fi
else
    log_info "Step 2/3 (build) already completed — skipping"
    # Ensure images are loaded into Kind (may be missing after wsl restart)
    if cluster_is_alive && ! images_in_kind; then
        log_info "Loading cached images into Kind..."
        load_images_to_kind
    fi
fi

# ─── STEP 3: Application layer ───────────────────────────────────────────

if ! is_step_done "deploy"; then
    log_section "Step 3/3 ─ Deploying application services"
    "${AIOPS_SH}" deploy
    mark_step_done "deploy"
else
    log_info "Step 3/3 (deploy) already completed — skipping"
fi

# ─── Done ─────────────────────────────────────────────────────────────────

clear_state
log_section "✅ Platform fully deployed!"
"${AIOPS_SH}" webui

echo ""
log_info "Start all port-forwards:"
echo "  ./apps/webui/aiops.sh portforward"
echo ""
