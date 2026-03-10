#!/usr/bin/env bash
# =============================================================================
# Interactive Setup - Modern Configuration Management
# Saves configuration to .env file for reuse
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
ENV_EXAMPLE=".env.example"

# Cleanup on exit
cleanup() {
    echo ""
    log_info "Setup complete! Configuration saved to ${ENV_FILE}"
}
trap cleanup EXIT

# ==========================
# HELPER FUNCTIONS
# ==========================

prompt_input() {
    local var_name=$1
    local prompt_text=$2
    local default_value=${3:-}
    local is_secret=${4:-false}
    
    if [ -n "$default_value" ]; then
        prompt_text="$prompt_text [${CYAN}$default_value${NC}]"
    fi
    
    echo -ne "${BLUE}→${NC} $prompt_text: "
    
    local value
    if [ "$is_secret" = true ]; then
        read -s -r -t 300 value || { echo ""; value=""; }
        echo ""
    else
        read -r -t 300 value || { echo ""; value=""; }
    fi
    
    # Use default if empty
    if [ -z "$value" ] && [ -n "$default_value" ]; then
        value="$default_value"
    fi
    
    # Validate non-empty for required fields
    if [ -z "$value" ] && [ -z "$default_value" ]; then
        log_error "Value cannot be empty!"
        prompt_input "$var_name" "$prompt_text" "$default_value" "$is_secret"
        return
    fi
    
    # Export to current session and save for writing
    export "$var_name=$value"
    eval "CONFIG_$var_name=\"$value\""
}

prompt_yes_no() {
    local prompt_text=$1
    local default=${2:-y}
    
    if [ "$default" = "y" ]; then
        prompt_text="$prompt_text [${GREEN}Y${NC}/n]"
    else
        prompt_text="$prompt_text [y/${RED}N${NC}]"
    fi
    
    echo -ne "${BLUE}→${NC} $prompt_text: "
    read -r -t 300 answer || { echo ""; answer=""; }
    
    # Use default if empty or timeout
    if [ -z "$answer" ]; then
        answer=$default
    fi
    
    case "${answer,,}" in
        y|yes) return 0 ;;
        n|no) return 1 ;;
        *) 
            log_warn "Please answer yes (y) or no (n)"
            prompt_yes_no "$1" "$default"
            ;;
    esac
}

prompt_number() {
    local prompt_text=$1
    local min=$2
    local max=$3
    local default=${4:-$min}
    
    while true; do
        echo -ne "${BLUE}→${NC} $prompt_text [$min-$max] (default: ${CYAN}$default${NC}): "
        read -r -t 60 choice || { echo ""; return "$default"; }
        
        # Use default if empty
        if [ -z "$choice" ]; then
            echo "$default"
            return
        fi
        
        # Validate number range
        if [[ "$choice" =~ ^[0-9]+$ ]] && [ "$choice" -ge "$min" ] && [ "$choice" -le "$max" ]; then
            echo "$choice"
            return
        else
            log_warn "Invalid input. Please enter a number between $min and $max"
        fi
    done
}

# ==========================
# LOAD EXISTING CONFIG
# ==========================

load_existing_config() {
    if [ -f "$ENV_FILE" ]; then
        log_info "Found existing configuration: $ENV_FILE"
        if prompt_yes_no "Use existing configuration?" "y"; then
            # shellcheck disable=SC1090
            set -a
            source "$ENV_FILE"
            set +a
            log_info "Configuration loaded!"
            return 0
        fi
    fi
    return 1
}

# ==========================
# CONFIGURATION SECTIONS
# ==========================

configure_github() {
    log_section "GitHub Container Registry Configuration"
    
    prompt_input "GITHUB_USERNAME" "GitHub username" "${GITHUB_USERNAME:-}"
    
    if prompt_yes_no "Configure GitHub token?" "y"; then
        echo ""
        log_info "To create GitHub token:"
        log_info "  1. Go to: ${CYAN}https://github.com/settings/tokens${NC}"
        log_info "  2. Click 'Generate new token' → 'Classic'"
        log_info "  3. Select scope: ${YELLOW}write:packages${NC}"
        log_info "  4. Copy the token"
        echo ""
        prompt_input "GITHUB_TOKEN" "GitHub token (ghp_...)" "${GITHUB_TOKEN:-}" true
    fi
}

configure_gitverse() {
    log_section "GitVerse Registry Configuration"
    
    if prompt_yes_no "Use GitVerse registry?" "y"; then
        prompt_input "GITVERSE_USERNAME" "GitVerse username" "${GITVERSE_USERNAME:-}"
        
        if prompt_yes_no "Configure GitVerse token?" "y"; then
            echo ""
            log_info "To create GitVerse token:"
            log_info "  1. Go to: ${CYAN}https://gitverse.ru${NC}"
            log_info "  2. Click on ${YELLOW}user icon${NC} → ${YELLOW}Настройки${NC}"
            log_info "  3. Open tab ${YELLOW}Управление Токенами${NC}"
            log_info "  4. Enter token name (e.g., 'aiops-docker-push')"
            log_info "  5. ${RED}IMPORTANT:${NC} Check these permissions:"
            log_info "     ☑ ${YELLOW}Репозитории${NC} (for git operations)"
            log_info "     ☑ ${GREEN}Чтение${NC} (read:packages)"
            log_info "     ☑ ${GREEN}Запись${NC} (write:packages) ${RED}← REQUIRED FOR DOCKER PUSH!${NC}"
            log_info "  6. Click ${YELLOW}Генерировать токен${NC}"
            log_info "  7. ${RED}COPY THE TOKEN IMMEDIATELY!${NC} It won't show again"
            log_info ""
            log_warn "Token format: ${CYAN}gvp_xxxxx...${NC}"
            log_warn "Documentation: https://gitverse.ru/docs/account-and-profile/tokens-uc/"
            echo ""
            prompt_input "GITVERSE_TOKEN" "GitVerse token (gvp_...)" "${GITVERSE_TOKEN:-}" true
        fi
        
        export USE_GITVERSE="true"
        eval "CONFIG_USE_GITVERSE=true"
    else
        export USE_GITVERSE="false"
        eval "CONFIG_USE_GITVERSE=false"
    fi
}

configure_llm_backend() {
    log_section "LLM Backend Configuration"
    
    echo -e "${CYAN}Choose LLM backend:${NC}"
    echo ""
    echo "  1) ${BLUE}Auto${NC} (Ollama → Anthropic) - Recommended"
    echo "  2) ${GREEN}Ollama only${NC} - FREE, local, open-source"
    echo "  3) ${YELLOW}Anthropic only${NC} - Cloud API, paid, high quality"
    echo ""
    
    local choice
    choice=$(prompt_number "Select backend" 1 3 1)
    
    case "$choice" in
        1)
            export LLM_BACKEND="auto"
            eval "CONFIG_LLM_BACKEND=auto"
            ;;
        2)
            export LLM_BACKEND="ollama"
            eval "CONFIG_LLM_BACKEND=ollama"
            ;;
        3)
            export LLM_BACKEND="anthropic"
            eval "CONFIG_LLM_BACKEND=anthropic"
            ;;
    esac
    
    log_info "Selected: ${CYAN}${LLM_BACKEND}${NC}"
    
    if [ "$LLM_BACKEND" != "ollama" ]; then
        if prompt_yes_no "Configure Anthropic API key?" "n"; then
            echo ""
            log_info "Get API key from: ${CYAN}https://console.anthropic.com/settings/keys${NC}"
            echo ""
            prompt_input "ANTHROPIC_API_KEY" "Anthropic API key (sk-ant-...)" "${ANTHROPIC_API_KEY:-}" true
        fi
    fi
}

configure_deployment() {
    log_section "Deployment Configuration"
    
    prompt_input "VERSION" "Image version tag" "${VERSION:-latest}"
    
    echo -e "${CYAN}Choose deployment mode:${NC}"
    echo ""
    echo "  1) ${GREEN}Full${NC} - Deploy all components (Ollama + 6 services)"
    echo "  2) ${YELLOW}Minimal${NC} - Deploy only new components (no Ollama)"
    echo "  3) ${BLUE}Custom${NC} - Select components manually"
    echo ""
    
    local choice
    choice=$(prompt_number "Select deployment mode" 1 3 1)
    
    case "$choice" in
        1)
            export DEPLOY_MODE="full"
            eval "CONFIG_DEPLOY_MODE=full"
            ;;
        2)
            export DEPLOY_MODE="minimal"
            eval "CONFIG_DEPLOY_MODE=minimal"
            ;;
        3)
            export DEPLOY_MODE="custom"
            eval "CONFIG_DEPLOY_MODE=custom"
            # TODO: implement custom selection
            ;;
    esac
    
    log_info "Selected: ${CYAN}${DEPLOY_MODE}${NC}"
}

configure_web_access() {
    log_section "Web Access Configuration"
    
    echo -e "${CYAN}Configure automatic port forwarding for web access:${NC}"
    echo ""
    
    if prompt_yes_no "Enable port forwarding after deployment?" "y"; then
        export AUTO_PORT_FORWARD="true"
        eval "CONFIG_AUTO_PORT_FORWARD=true"
        
        prompt_input "ARGOCD_PORT" "ArgoCD port" "${ARGOCD_PORT:-8080}"
        prompt_input "LLM_ROUTER_PORT" "LLM Router port" "${LLM_ROUTER_PORT:-8081}"
        prompt_input "GRAFANA_PORT" "Grafana port" "${GRAFANA_PORT:-3000}"
    else
        export AUTO_PORT_FORWARD="false"
        eval "CONFIG_AUTO_PORT_FORWARD=false"
    fi
}

# ==========================
# SAVE CONFIGURATION
# ==========================

save_config() {
    log_section "Saving Configuration"
    
    cat > "$ENV_FILE" << EOF
# =============================================================================
# AIOps Platform Configuration
# Generated: $(date)
# =============================================================================

# GitHub Container Registry
GITHUB_USERNAME=${CONFIG_GITHUB_USERNAME:-}
GITHUB_TOKEN=${CONFIG_GITHUB_TOKEN:-}

# GitVerse Registry
USE_GITVERSE=${CONFIG_USE_GITVERSE:-false}
GITVERSE_USERNAME=${CONFIG_GITVERSE_USERNAME:-}
GITVERSE_TOKEN=${CONFIG_GITVERSE_TOKEN:-}

# LLM Backend
LLM_BACKEND=${CONFIG_LLM_BACKEND:-auto}
ANTHROPIC_API_KEY=${CONFIG_ANTHROPIC_API_KEY:-}

# Deployment
VERSION=${CONFIG_VERSION:-latest}
DEPLOY_MODE=${CONFIG_DEPLOY_MODE:-full}

# Web Access
AUTO_PORT_FORWARD=${CONFIG_AUTO_PORT_FORWARD:-true}
ARGOCD_PORT=${CONFIG_ARGOCD_PORT:-8080}
LLM_ROUTER_PORT=${CONFIG_LLM_ROUTER_PORT:-8081}
GRAFANA_PORT=${CONFIG_GRAFANA_PORT:-3000}
EOF
    
    chmod 600 "$ENV_FILE"  # Secure permissions
    log_info "Configuration saved to: ${GREEN}${ENV_FILE}${NC}"
    
    # Create .env.example without secrets
    cat > "$ENV_EXAMPLE" << EOF
# =============================================================================
# AIOps Platform Configuration Template
# Copy to .env and fill in your values
# =============================================================================

# GitHub Container Registry
GITHUB_USERNAME=your-github-username
GITHUB_TOKEN=ghp_your_github_token_here

# GitVerse Registry
USE_GITVERSE=true
GITVERSE_USERNAME=your-gitverse-username
GITVERSE_TOKEN=your-gitverse-token-here

# LLM Backend (auto, ollama, anthropic)
LLM_BACKEND=auto
ANTHROPIC_API_KEY=sk-ant-api03-your-key-here

# Deployment
VERSION=latest
DEPLOY_MODE=full

# Web Access
AUTO_PORT_FORWARD=true
ARGOCD_PORT=8080
LLM_ROUTER_PORT=8081
GRAFANA_PORT=3000
EOF
    
    log_info "Template saved to: ${GREEN}${ENV_EXAMPLE}${NC}"
}

show_summary() {
    log_section "Configuration Summary"
    
    echo ""
    echo -e "${CYAN}GitHub:${NC}"
    echo "  Username: ${CONFIG_GITHUB_USERNAME:-not set}"
    echo "  Token:    ${CONFIG_GITHUB_TOKEN:+configured}"
    
    echo ""
    echo -e "${CYAN}GitVerse:${NC}"
    if [ "${CONFIG_USE_GITVERSE:-false}" = "true" ]; then
        echo "  Enabled:  ${GREEN}yes${NC}"
        echo "  Username: ${CONFIG_GITVERSE_USERNAME:-not set}"
        echo "  Token:    ${CONFIG_GITVERSE_TOKEN:+configured}"
    else
        echo "  Enabled:  ${YELLOW}no${NC}"
    fi
    
    echo ""
    echo -e "${CYAN}LLM Backend:${NC}"
    echo "  Mode:     ${CONFIG_LLM_BACKEND:-auto}"
    if [ "${CONFIG_LLM_BACKEND:-auto}" != "ollama" ]; then
        echo "  API Key:  ${CONFIG_ANTHROPIC_API_KEY:+configured}"
    fi
    
    echo ""
    echo -e "${CYAN}Deployment:${NC}"
    echo "  Version:  ${CONFIG_VERSION:-latest}"
    echo "  Mode:     ${CONFIG_DEPLOY_MODE:-full}"
    
    echo ""
    echo -e "${CYAN}Web Access:${NC}"
    if [ "${CONFIG_AUTO_PORT_FORWARD:-true}" = "true" ]; then
        echo "  Port Forward: ${GREEN}enabled${NC}"
        echo "  ArgoCD:       http://localhost:${CONFIG_ARGOCD_PORT:-8080}"
        echo "  LLM Router:   http://localhost:${CONFIG_LLM_ROUTER_PORT:-8081}"
        echo "  Grafana:      http://localhost:${CONFIG_GRAFANA_PORT:-3000}"
    else
        echo "  Port Forward: ${YELLOW}disabled${NC}"
    fi
    echo ""
}

show_next_steps() {
    log_section "Next Steps"
    
    echo ""
    log_info "Configuration complete! You can now:"
    echo ""
    echo "  ${GREEN}1.${NC} Deploy everything:     ${CYAN}./deploy-all.sh${NC}"
    echo "  ${GREEN}2.${NC} Build & push images:   ${CYAN}./build-and-push.sh${NC}"
    echo "  ${GREEN}3.${NC} Manual deployment:     ${CYAN}kubectl apply -f ...${NC}"
    echo ""
    log_info "To modify configuration: ${CYAN}./setup.sh${NC} or edit ${CYAN}${ENV_FILE}${NC}"
    echo ""
}

# ==========================
# MAIN
# ==========================

main() {
    clear
    
    echo -e "${MAGENTA}"
    echo "╔════════════════════════════════════════════════════════════════╗"
    echo "║                                                                ║"
    echo "║           AIOps Platform - Interactive Setup                  ║"
    echo "║                                                                ║"
    echo "║  This wizard will guide you through configuration             ║"
    echo "║  and save settings to .env for future use                     ║"
    echo "║                                                                ║"
    echo "╚════════════════════════════════════════════════════════════════╝"
    echo -e "${NC}"
    echo ""
    
    # Try to load existing config
    if ! load_existing_config; then
        # Configure step by step
        configure_github
        echo ""
        configure_gitverse
        echo ""
        configure_llm_backend
        echo ""
        configure_deployment
        echo ""
        configure_web_access
        echo ""
        
        # Save configuration
        save_config
    fi
    
    # Show summary
    echo ""
    show_summary
    
    # Confirm
    echo ""
    if ! prompt_yes_no "Configuration looks good?" "y"; then
        log_warn "Restarting setup..."
        sleep 1
        exec "$0"
    fi
    
    # Next steps
    echo ""
    show_next_steps
}

main "$@"
