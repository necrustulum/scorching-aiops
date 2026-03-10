#!/usr/bin/env bash
# =============================================================================
# Deploy All  —  Full Platform Deployment
# Usage: ./deploy-all.sh
# Workflow: init infra → build images → deploy app layer
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$(realpath "${BASH_SOURCE[0]}")")" && pwd)"
AIOPS_SH="${SCRIPT_DIR}/apps/webui/aiops.sh"
BUILD_SH="${SCRIPT_DIR}/build-and-push.sh"
ENV_FILE="${SCRIPT_DIR}/.env"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

log_info()    { echo -e "${GREEN}[✓]${NC} $1"; }
log_warn()    { echo -e "${YELLOW}[!]${NC} $1"; }
log_error()   { echo -e "${RED}[✗]${NC} $1"; }
log_section() { echo -e "\n${BLUE}════════════════════════════════════════${NC}"; echo -e "${BLUE}  $1${NC}"; echo -e "${BLUE}════════════════════════════════════════${NC}\n"; }

# Load .env if it exists
if [[ -f "${ENV_FILE}" ]]; then
    log_info "Loading .env..."
    # Export variables, skip comments and blank lines
    set -o allexport
    # shellcheck source=/dev/null
    source "${ENV_FILE}"
    set +o allexport
else
    log_warn ".env not found. Run ./setup.sh first to configure credentials."
    log_warn "Continuing with defaults (no registry push will be attempted)."
fi

# Validate required files exist
if [[ ! -f "${AIOPS_SH}" ]]; then
    log_error "aiops.sh not found at: ${AIOPS_SH}"
    log_error "Are you running from the project root?"
    exit 1
fi
chmod +x "${AIOPS_SH}" "${BUILD_SH}" 2>/dev/null || true

# ─── STEP 1: Infrastructure ────────────────────────────────────────────────
log_section "Step 1/3 ─ Infrastructure (kind cluster + kafka + argocd + clickhouse + neo4j + observability)"
"${AIOPS_SH}" init

# ─── STEP 2: Build & Kind-load images ─────────────────────────────────────
log_section "Step 2/3 ─ Build images & load into kind"

# Check if GITHUB_TOKEN is available for pushing; if not, build-only mode
if [[ -z "${GITHUB_TOKEN:-}" ]]; then
    log_warn "GITHUB_TOKEN not set — images will be built and kind-loaded only (no registry push)."
    log_warn "Set GITHUB_TOKEN in .env to also push to ghcr.io."
    export AUTO_PUSH=n
fi

# Build all images and kind-load them (AUTO_PUSH=y pushes to ghcr.io too)
export AUTO_PUSH="${AUTO_PUSH:-n}"
"${BUILD_SH}"

# ─── STEP 3: Application layer ─────────────────────────────────────────────
log_section "Step 3/3 ─ Deploying application services (WebUI, Orchestrator, Remediation Controller)"
"${AIOPS_SH}" deploy

# ─── Done ──────────────────────────────────────────────────────────────────
log_section "✅ Platform fully deployed!"
"${AIOPS_SH}" webui

echo ""
log_info "Start all port-forwards with a single command:"
echo ""
echo "  ./apps/webui/aiops.sh portforward"
echo ""
