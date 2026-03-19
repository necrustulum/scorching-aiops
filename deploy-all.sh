#!/usr/bin/env bash
# =============================================================================
# Deploy All — Full Platform Deployment with Resume Support
# Usage: ./deploy-all.sh           # resume from last checkpoint (or fresh start)
#        ./deploy-all.sh --fresh   # destroy cluster and start from scratch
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
    # Show init sub-steps if init is in progress
    if [[ -f "${STATE_DIR}/init-substeps" ]] && ! is_step_done "init"; then
        echo ""
        echo -e "  ${CYAN}Init sub-steps completed:${NC}"
        while IFS= read -r sub; do
            echo -e "    ${GREEN}✔${NC} ${sub}"
        done < "${STATE_DIR}/init-substeps"
    fi
    echo ""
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
    (no args)       Resume from last checkpoint, or start fresh
    --fresh         Destroy cluster and start from scratch
    --status        Show deployment progress
    --help          Show this help

State: ${STATE_FILE}

If the script crashes or times out, just re-run ./deploy-all.sh
It resumes from the exact sub-step where it stopped.
HELPEOF
            exit 0 ;;
    esac
done

# ─── Graceful interrupt ───────────────────────────────────────────────────

trap 'echo ""; log_warn "Interrupted! State saved. Re-run ./deploy-all.sh to resume."; exit 130' INT TERM

# ─── Load .env ─────────────────────────────────────────────────────────────

if [[ -f "${ENV_FILE}" ]]; then
    log_info "Loading .env..."
    set -o allexport; source "${ENV_FILE}"; set +o allexport
fi

# Validate required files
for f in "${AIOPS_SH}" "${BUILD_SH}"; do
    if [[ ! -f "$f" ]]; then
        log_error "Required file not found: $f"
        exit 1
    fi
done
chmod +x "${AIOPS_SH}" "${BUILD_SH}" 2>/dev/null || true

# ─── Fresh mode ───────────────────────────────────────────────────────────

if [[ "$MODE" == "fresh" ]]; then
    log_section "🔄 Fresh deployment — destroying old cluster"
    "${AIOPS_SH}" destroy 2>/dev/null || true
    clear_state
    log_info "State cleared. Starting from scratch."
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
    export AUTO_PUSH="${AUTO_PUSH:-n}"
    "${BUILD_SH}"
    mark_step_done "build"
else
    log_info "Step 2/3 (build) already completed — skipping"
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
log_info "Start all port-forwards with a single command:"
echo ""
echo "  ./apps/webui/aiops.sh portforward"
echo ""
