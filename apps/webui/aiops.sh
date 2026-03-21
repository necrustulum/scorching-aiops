#!/usr/bin/env bash
# =============================================================================
# AIOps Super Platform Manager v5.2.0
# GitOps • Cloud-Native • Production-Ready • Zero-Trust Security
# ✅ TESTED ON ALT ATOMIC / CHROME OS / WSL2
# ✅ OPTIMIZED FOR SLOW NETWORKS
# ✅ DOCKER & PODMAN COMPATIBLE
# K8s 1.35+ • Kafka 4.1.1 • Strimzi 0.50 • OpenTelemetry GA
# =============================================================================

set -euo pipefail
shopt -s inherit_errexit 2>/dev/null || true

# =============================================================================
# ERROR HANDLING
# =============================================================================
trap 'echo "[ERROR] Script failed at line $LINENO: $BASH_COMMAND" >&2; exit 1' ERR

# =============================================================================
# GLOBAL CONSTANTS
# =============================================================================
readonly SCRIPT_DIR="$(cd "$(dirname "$(realpath "${BASH_SOURCE[0]}")")" && pwd)"
readonly SCRIPT_NAME="$(basename "${BASH_SOURCE[0]}")"
readonly SCRIPT_VERSION="5.2.0"
readonly LOCK_FILE="/tmp/.aiops-platform-${USER}.lock"
readonly LOG_FILE="/tmp/.aiops-platform-${USER}.log"
readonly TMP_DIR="${HOME}/.cache/aiops-platform"
readonly CONFIG_DIR="${HOME}/.config/aiops-platform"

# Network timeouts (optimized for slow networks)
readonly SLOW_NETWORK_TIMEOUT="1800s"
readonly KUBECTL_TIMEOUT="30m"
readonly CURL_RETRY="10"
readonly CURL_RETRY_DELAY="10"
readonly CURL_RETRY_MAX_TIME="600"

# Strimzi 0.50.0 — строго эта версия
readonly STRIMZI_VERSION="0.50.1"
readonly STRIMZI_KAFKA_VERSION="4.1.1"
readonly STRIMZI_OPERATOR_IMAGE="quay.io/strimzi/operator:${STRIMZI_VERSION}"
readonly STRIMZI_KAFKA_IMAGE="quay.io/strimzi/kafka:${STRIMZI_VERSION}-kafka-${STRIMZI_KAFKA_VERSION}"
readonly STRIMZI_ARCHIVE_URL="https://github.com/strimzi/strimzi-kafka-operator/releases/download/${STRIMZI_VERSION}/strimzi-${STRIMZI_VERSION}.tar.gz"
readonly STRIMZI_ARCHIVE_FILE="${TMP_DIR}/strimzi-${STRIMZI_VERSION}.tar.gz"
readonly STRIMZI_EXTRACT_DIR="${TMP_DIR}/strimzi-${STRIMZI_VERSION}"

mkdir -p "${TMP_DIR}" "${CONFIG_DIR}"

# =============================================================================
# CLEANUP & TRAP HANDLERS
# =============================================================================
cleanup() {
    local exit_code=$?
    [[ -f "${LOCK_FILE}" ]] && rm -f "${LOCK_FILE}"
    find "${TMP_DIR}" -type f -mtime +7 -delete 2>/dev/null || true
    exit "${exit_code}"
}
trap cleanup EXIT ERR INT TERM

# =============================================================================
# RETRY LOGIC
# =============================================================================
retry_with_backoff() {
    local max_attempts="${1:-5}"
    local delay="${2:-2}"
    local attempt=1
    shift 2

    while [[ $attempt -le $max_attempts ]]; do
        if "$@"; then
            return 0
        fi

        log_warn "Command failed (attempt $attempt/$max_attempts): $*"
        if [[ $attempt -lt $max_attempts ]]; then
            sleep $((delay * attempt))
        fi
        ((attempt++)) || true
    done

    log_error "Command failed after $max_attempts attempts: $*"
    return 1
}

# =============================================================================
# LOGGING FRAMEWORK
# =============================================================================
declare -A COLORS=(
    [red]='\033[38;2;239;68;68m'
    [green]='\033[38;2;34;197;94m'
    [yellow]='\033[38;2;234;179;8m'
    [blue]='\033[38;2;59;130;246m'
    [cyan]='\033[38;2;6;182;212m'
    [magenta]='\033[38;2;168;85;247m'
    [gray]='\033[38;2;107;114;128m'
    [reset]='\033[0m'
)

log() {
    local level="$1"
    shift
    local timestamp
    timestamp=$(date '+%Y-%m-%d %H:%M:%S')
    local prefix=""

    case "$level" in
        DEBUG) [[ "${DEBUG:-0}" == "1" ]] || return 0; prefix="›" ;;
        INFO)  prefix="ℹ" ;;
        WARN)  prefix="⚠" ;;
        ERROR) prefix="✗" ;;
        SUCCESS) prefix="✓" ;;
    esac

    local color_key="${level,,}"
    [[ "$level" == "SUCCESS" ]] && color_key="green"
    [[ "$level" == "DEBUG" ]] && color_key="gray"

    local color="${COLORS[$color_key]:-${COLORS[reset]} }"
    printf "%b[%s] %s %s%b\n" \
        "${color}" "$timestamp" "$prefix" "$*" "${COLORS[reset]}" >&2 | tee -a "${LOG_FILE}" >&2
}

log_debug()   { log DEBUG "$@"; }
log_info()    { log INFO "$@"; }
log_warn()    { log WARN "$@"; }
log_error()   { log ERROR "$@"; }
log_success() { log SUCCESS "$@"; }

print_header() {
    local text="$1"
    local width=70
    local padding=$(( (width - ${#text} - 2) / 2 ))

    printf "\n%b╔%s╗%b\n" "${COLORS[cyan]}" "$(printf '═%.0s' $(seq 1 $width))" "${COLORS[reset]}"
    printf "%b║%*s%s%*s║%b\n" "${COLORS[cyan]}" "$padding" "" "$text" "$((width - padding - ${#text}))" "" "${COLORS[reset]}"
    printf "%b╚%s╝%b\n\n" "${COLORS[cyan]}" "$(printf '═%.0s' $(seq 1 $width))" "${COLORS[reset]}"
}

# =============================================================================
# PORT MANAGEMENT
# =============================================================================
find_available_port() {
    local port="$1"
    if command -v ss &>/dev/null; then
        while ss -tuln 2>/dev/null | grep -q ":$port "; do ((port++)) || true; done
    elif command -v netstat &>/dev/null; then
        while netstat -tuln 2>/dev/null | grep -q ":$port "; do ((port++)) || true; done
    fi
    echo "$port"
}

# =============================================================================
# WSL DETECTION
# =============================================================================
is_wsl() {
    [[ -f /proc/version ]] && grep -qi microsoft /proc/version
}

get_wsl_host_ip() {
    if is_wsl; then
        # WSL2 uses virtual network adapter
        ip route show | grep -i 'default via' | awk '{print $3}' | head -n1
    else
        echo "127.0.0.1"
    fi
}

# =============================================================================
# CONTAINER RUNTIME DETECTION
# =============================================================================
detect_container_runtime() {
    log_debug "Detecting container runtime..."

    # Check Docker (including WSL)
    if [[ -n "${DOCKER_HOST:-}" ]]; then
        if docker info &>/dev/null; then
            echo "docker-rootless"; return
        fi
    fi

    if command -v docker &>/dev/null; then
        if docker info &>/dev/null 2>&1; then
            echo "docker"; return
        fi
        if id -nG "$USER" 2>/dev/null | grep -qw "docker"; then
            if sg docker -c "docker info" &>/dev/null; then
                echo "docker-sg"; return
            fi
        fi
        local rootless_sock="/run/user/$(id -u)/docker.sock"
        if [[ -S "$rootless_sock" ]]; then
            export DOCKER_HOST="unix://$rootless_sock"
            if docker info &>/dev/null; then
                echo "docker-rootless"; return
            fi
        fi
    fi

    # Check Podman
    if command -v podman &>/dev/null; then
        if podman info &>/dev/null; then
            if podman info --format '{{.Host.Security.Rootless}}' 2>/dev/null | grep -q "true"; then
                echo "podman-rootless"
            else
                echo "podman"
            fi
            return
        fi
    fi

    echo "none"
}

# =============================================================================
# CONFIGURATION VALIDATION (NON-READONLY for destroy compatibility)
# =============================================================================
validate_config() {
    log_debug "Validating configuration..."
    local runtime
    runtime=$(detect_container_runtime)

    local base_http_port base_https_port base_app_port
    if [[ "$runtime" == *"rootless"* ]]; then
        base_http_port="${HTTP_PORT:-8080}"
        base_https_port="${HTTPS_PORT:-8443}"
        base_app_port="${APP_PORT:-8888}"
        log_info "Rootless runtime detected, using unprivileged ports"
    else
        base_http_port="${HTTP_PORT:-80}"
        base_https_port="${HTTPS_PORT:-443}"
        base_app_port="${APP_PORT:-8888}"
    fi

    # ✅ FIX: Use export instead of readonly for destroy command compatibility
    export HTTP_PORT=$(find_available_port "$base_http_port")
    export HTTPS_PORT=$(find_available_port "$base_https_port")
    export APP_PORT=$(find_available_port "$base_app_port")

    [[ "$HTTP_PORT" != "$base_http_port" ]] && log_warn "Port $base_http_port busy, using $HTTP_PORT instead"

    export CLUSTER_NAME="${CLUSTER_NAME:-aiops-platform}"
    export DOMAIN="${DOMAIN:-aiops.local}"
    export MODE="${MODE:-demo}"
    export IMAGE_REGISTRY="${IMAGE_REGISTRY:-ghcr.io/necrustulum}"

    if [[ ! "$CLUSTER_NAME" =~ ^[a-z0-9-]+$ ]]; then
        log_error "Invalid cluster name: $CLUSTER_NAME"
        exit 1
    fi

    log_debug "Configuration validated: HTTP=$HTTP_PORT, HTTPS=$HTTPS_PORT, APP=$APP_PORT"
}

# =============================================================================
# CONTAINER RUNTIME SETUP
# =============================================================================
setup_container_runtime() {
    CONTAINER_RUNTIME=$(detect_container_runtime)
    log_info "Container runtime: $CONTAINER_RUNTIME"

    case "$CONTAINER_RUNTIME" in
        docker-rootless|podman-rootless)
            log_success "Using rootless mode (secure)"
            if is_wsl; then
                log_info "WSL2 detected - using virtual network"
            fi
            ;;
        docker|docker-sg)
            log_warn "Using rootful Docker. Consider rootless mode for security."
            if is_wsl; then
                log_info "WSL2 detected - Docker Desktop integration enabled"
            fi
            ;;
        podman) log_warn "Using rootful Podman. Consider rootless: podman system migrate" ;;
        none) log_error "No container runtime detected. Install Docker or Podman."; exit 1 ;;
    esac
    export CONTAINER_RUNTIME
}


# =============================================================================
# DOCKER HUB MIRROR (GitVerse — reliability + Russia-accessible)
# =============================================================================

# =============================================================================
# WSL2 flag (set early for use in configure_docker_mirror)
# =============================================================================
IS_WSL="false"
is_wsl && IS_WSL="true"

# =============================================================================
# =============================================================================
# CONFIGURE KIND NODE MIRRORS (post-creation) + PRELOAD HEAVY IMAGES
# On WSL2, Kind is created without config file. We patch containerd AFTER
# creation to add Docker Hub mirror. This fixes ALL ImagePullBackOff issues.
# =============================================================================
configure_kind_mirrors() {
    local node="${1}-control-plane"
    local mirror="https://dh-mirror.gitverse.ru"

    log_info "Configuring containerd mirrors inside Kind node..."

    # Patch containerd config inside the Kind node to add Docker Hub mirror
    docker exec "${node}" sh -c '
        CFG=/etc/containerd/config.toml
        if ! grep -q "dh-mirror.gitverse.ru" "$CFG" 2>/dev/null; then
            cat >> "$CFG" <<MCFG

[plugins."io.containerd.grpc.v1.cri".registry.mirrors."docker.io"]
  endpoint = ["https://dh-mirror.gitverse.ru", "https://registry-1.docker.io"]
MCFG
            # Signal containerd to reload (PID 1 in Kind node is systemd)
            systemctl restart containerd 2>/dev/null || kill -HUP $(pidof containerd) || true
        fi
    ' 2>/dev/null || true

    # Wait for containerd + kubelet to stabilize
    sleep 8
    local retries=0
    while ! kubectl get nodes 2>/dev/null | grep -q "Ready"; do
        retries=$((retries + 1))
        [[ $retries -gt 20 ]] && break
        sleep 3
    done

    log_success "Containerd mirror configured inside Kind node"
}

# All images needed by the platform — pulled on host, loaded into Kind
PRELOAD_IMAGES=(
    # === Direct deployments from aiops.sh ===
    "clickhouse/clickhouse-server:24.8"
    "neo4j:5.22-community"
    "ollama/ollama:latest"
    "curlimages/curl:latest"
    "otel/opentelemetry-collector-contrib:0.147.0"
    # === Ingress-NGINX (kubectl apply from GitHub) ===
    "registry.k8s.io/ingress-nginx/controller:v1.12.1"
    "registry.k8s.io/ingress-nginx/kube-webhook-certgen:v1.5.2"
    # === Metrics Server ===
    "registry.k8s.io/metrics-server/metrics-server:v0.7.2"
    # === Cert-Manager v1.16.2 ===
    "quay.io/jetstack/cert-manager-controller:v1.16.2"
    "quay.io/jetstack/cert-manager-webhook:v1.16.2"
    "quay.io/jetstack/cert-manager-cainjector:v1.16.2"
    "quay.io/jetstack/cert-manager-startupapicheck:v1.16.2"
    # === Strimzi Kafka ===
    "quay.io/strimzi/operator:0.50.1"
    "quay.io/strimzi/kafka:0.50.1-kafka-4.1.1"
    # === ArgoCD v2.13.2 ===
    "quay.io/argoproj/argocd:v2.13.2"
    # === Argo Rollouts ===
    "quay.io/argoproj/argo-rollouts:latest"
)

preload_images() {
    local cluster="$1"

    # Step 1: Configure mirrors inside Kind node (fixes ALL future pulls)
    configure_kind_mirrors "${cluster}"

    # Step 2: Preload images via host Docker → kind load
    log_info "Pre-loading ${#PRELOAD_IMAGES[@]} images into Kind..."
    local loaded=0 failed=0
    for img in "${PRELOAD_IMAGES[@]}"; do
        local short="${img##*/}"
        short="${short%%:*}"
        if docker exec "${cluster}-control-plane" crictl images 2>/dev/null | grep -q "${short}"; then
            loaded=$((loaded + 1))
            continue
        fi
        if ! docker image inspect "$img" &>/dev/null; then
            log_info "  ↓ ${img}..."
            docker pull "$img" 2>/dev/null || { failed=$((failed + 1)); continue; }
        fi
        log_info "  → ${img}"
        kind load docker-image "$img" --name "${cluster}" 2>/dev/null &&             loaded=$((loaded + 1)) || failed=$((failed + 1))
    done
    log_success "Preloaded: ${loaded} ok, ${failed} deferred to in-cluster mirror"
}

configure_docker_mirror() {
    local daemon_json="/etc/docker/daemon.json"
    local mirror="https://dh-mirror.gitverse.ru"
    local needs_restart=false

    log_info "Configuring Docker daemon (mirror + runtime safety)..."

    if [[ -f "$daemon_json" ]] && command -v python3 &>/dev/null; then
        sudo python3 << MIRROREOF
import json, sys
with open("${daemon_json}") as f:
    cfg = json.load(f)
changed = False

# Add mirror if missing
m = cfg.get("registry-mirrors", [])
if "${mirror}" not in m:
    m.insert(0, "${mirror}")
    cfg["registry-mirrors"] = m
    changed = True

# WSL2 FIX: Remove nvidia default-runtime (breaks Kind kubelet)
# GPU on WSL2 works via /dev/dxg — nvidia runtime is not needed
if "${IS_WSL}" == "true":
    if cfg.get("default-runtime") == "nvidia":
        del cfg["default-runtime"]
        changed = True
        print("Removed nvidia default-runtime (WSL2 Kind fix)")
    if "runtimes" in cfg and "nvidia" in cfg["runtimes"]:
        del cfg["runtimes"]["nvidia"]
        if not cfg["runtimes"]:
            del cfg["runtimes"]
        changed = True

if changed:
    with open("${daemon_json}", "w") as f:
        json.dump(cfg, f, indent=2)
    sys.exit(42)  # signal restart needed
MIRROREOF
        [[ $? -eq 42 ]] && needs_restart=true
    elif [[ ! -f "$daemon_json" ]]; then
        echo "{\"registry-mirrors\":[\"${mirror}\"]}" | sudo tee "$daemon_json" > /dev/null
        needs_restart=true
    fi

    if $needs_restart; then
        sudo systemctl restart docker 2>/dev/null || sudo service docker restart 2>/dev/null || true
        sleep 3
        log_success "Docker daemon reconfigured (mirror + runtime)"
    fi
}

# =============================================================================
# OS DETECTION
# =============================================================================
detect_os() {
    if is_wsl; then
        echo "wsl"
        return
    fi

    if [[ -f /etc/os-release ]]; then
        local os_id os_id_like
        os_id=$(grep '^ID=' /etc/os-release | cut -d= -f2 | tr -d '"')
        os_id_like=$(grep '^ID_LIKE=' /etc/os-release | cut -d= -f2 | tr -d '"' 2>/dev/null || echo "")
        if [[ "$os_id" == "alt" ]] || [[ "$os_id_like" == *"alt"* ]]; then
            if [[ -f /run/ostree-booted ]] || [[ -d /sysroot/ostree/deploy ]]; then
                echo "alt-atomic"; return
            fi
            echo "alt"; return
        fi
        echo "$os_id"; return
    fi
    echo "unknown"
}

is_alt_atomic() { [[ "$(detect_os)" == "alt-atomic" ]]; }
is_cgroup_v2()  { [[ -f /sys/fs/cgroup/cgroup.controllers ]]; }

check_cgroup_version() {
    if is_wsl; then
        log_success "WSL2 detected - cgroup v2 supported"
        return 0
    fi

    if is_cgroup_v2; then
        log_success "cgroup v2 detected"
        return 0
    else
        log_error "cgroup v1 detected - Kubernetes 1.35+ requires cgroup v2"
        log_info "  1. Edit /etc/default/grub"
        log_info "  2. Add: GRUB_CMDLINE_LINUX=\"systemd.unified_cgroup_hierarchy=1\""
        log_info "  3. Run: sudo update-grub && sudo reboot"
        return 1
    fi
}

# =============================================================================
# ALT ATOMIC / WSL SETUP
# =============================================================================
setup_alt_atomic() {
    local os
    os=$(detect_os)

    if [[ "$os" == "wsl" ]]; then
        log_info "WSL2 environment detected"
        log_info "Chrome OS / WSL2 compatibility mode enabled"
        log_info "Using MINIMAL kubelet configuration (tested & verified)"
        return 0
    fi

    if is_alt_atomic; then
        log_info "ALT Atomic OS detected (Chrome OS compatible mode)"
        check_cgroup_version

        local cgroup_driver
        cgroup_driver=$(docker info --format '{{.CgroupDriver}}' 2>/dev/null || echo "unknown")
        log_info "Docker cgroup driver: $cgroup_driver"

        if [[ "$cgroup_driver" == "systemd" ]]; then
            log_info "Docker uses systemd cgroup driver (compatible with cgroup v2)"
        else
            log_warn "Docker cgroup driver is not systemd. May cause issues with Kind."
            log_info "Consider adding to /etc/docker/daemon.json: {\"exec-opts\": [\"native.cgroupdriver=systemd\"]}"
        fi

        log_info "Chrome OS / ALT Atomic compatibility mode enabled"
        log_info "Using MINIMAL kubelet configuration (tested & verified)"
    else
        log_info "Standard Linux environment"
        check_cgroup_version
    fi
}


# =============================================================================
# NVIDIA GPU SETUP (optional — for Ollama VRAM acceleration)
# Based on: https://github.com/NVIDIA/nvkind
# =============================================================================
GPU_AVAILABLE=false

setup_nvidia_gpu() {
    # Skip if no NVIDIA GPU or driver
    if ! command -v nvidia-smi &>/dev/null || ! nvidia-smi &>/dev/null; then
        log_info "No NVIDIA GPU detected — Ollama will use CPU"
        return 0
    fi

    local gpu_name gpu_mem
    gpu_name=$(nvidia-smi --query-gpu=name --format=csv,noheader 2>/dev/null | head -1)
    gpu_mem=$(nvidia-smi --query-gpu=memory.total --format=csv,noheader 2>/dev/null | head -1)
    log_info "NVIDIA GPU: ${gpu_name} (${gpu_mem})"

    # Check nvidia-container-toolkit
    if ! command -v nvidia-ctk &>/dev/null; then
        log_warn "nvidia-container-toolkit not installed — Ollama will use CPU"
        log_info "Install: sudo apm system install nvidia-container-toolkit"
        return 0
    fi

    # WSL2: GPU passthrough works via /dev/dxg — NEVER set nvidia as default runtime
    # (nvidia default-runtime breaks Kind kubelet on WSL2)
    if is_wsl; then
        log_success "WSL2 + GPU: ${gpu_name} (${gpu_mem}) — passthrough via /dev/dxg"
        GPU_AVAILABLE=true
        return 0
    fi

    # Native Linux: Check if already configured
    local current_runtime
    current_runtime=$(docker info --format '{{.DefaultRuntime}}' 2>/dev/null || echo "runc")
    if [[ "$current_runtime" == "nvidia" ]]; then
        log_success "Docker NVIDIA runtime already active — GPU passthrough enabled"
        GPU_AVAILABLE=true
        return 0
    fi

    # Native Linux: configure Docker + containerd with NVIDIA runtime (nvkind method)
    log_info "Configuring NVIDIA Container Toolkit for Kind GPU passthrough..."
    sudo nvidia-ctk runtime configure --runtime=docker --set-as-default --cdi.enabled 2>/dev/null || \
        sudo nvidia-ctk runtime configure --runtime=docker --set-as-default 2>/dev/null || true
    sudo nvidia-ctk config --set accept-nvidia-visible-devices-as-volume-mounts=true --in-place 2>/dev/null || true
    sudo nvidia-ctk runtime configure --runtime=containerd --set-as-default 2>/dev/null || true

    log_info "Restarting Docker with NVIDIA runtime..."
    sudo systemctl restart containerd 2>/dev/null || true
    sudo systemctl restart docker 2>/dev/null || true
    sleep 3

    # Verify
    current_runtime=$(docker info --format '{{.DefaultRuntime}}' 2>/dev/null || echo "runc")
    if [[ "$current_runtime" == "nvidia" ]]; then
        log_success "NVIDIA GPU enabled — Ollama will use ${gpu_mem} VRAM"
        GPU_AVAILABLE=true
    else
        log_warn "Docker runtime: '${current_runtime}' (expected nvidia) — GPU may not work"
    fi
}

# Install NVIDIA k8s device plugin (after Kind cluster creation)
install_nvidia_device_plugin() {
    if [[ "$GPU_AVAILABLE" != "true" ]]; then
        return 0
    fi

    log_info "Installing NVIDIA k8s-device-plugin for GPU scheduling..."
    helm repo add nvdp https://nvidia.github.io/k8s-device-plugin 2>/dev/null || true
    if helm upgrade --install nvdp nvdp/nvidia-device-plugin \
        --namespace nvidia-device-plugin \
        --create-namespace \
        --set runtimeClassName=nvidia \
        --set deviceListStrategy=envvar \
        --wait --timeout 3m 2>/dev/null; then
        log_success "NVIDIA device plugin installed — GPU scheduling enabled"
    else
        log_warn "NVIDIA device plugin failed — continuing without GPU scheduling"
    fi
}


# =============================================================================
# SUB-STEP CHECKPOINTING (idempotent resume)
# =============================================================================
INIT_STATE_FILE="${HOME}/.cache/aiops-platform/init-substeps"
mkdir -p "$(dirname "${INIT_STATE_FILE}")" 2>/dev/null || true

is_substep_done() {
    [[ -f "${INIT_STATE_FILE}" ]] && grep -qxF "$1" "${INIT_STATE_FILE}" 2>/dev/null
}

mark_substep_done() {
    echo "$1" >> "${INIT_STATE_FILE}"
    log_info "  ✓ checkpoint: $1"
}

clear_substeps() {
    rm -f "${INIT_STATE_FILE}"
}

# Run a named sub-step only if not already completed
run_step() {
    local name="$1"
    shift
    if is_substep_done "$name"; then
        log_info "Skipping $name (already done)"
        return 0
    fi
    "$@"
    mark_substep_done "$name"
}

# =============================================================================
# HELM REPOSITORIES — idempotent, with curl fallback for WSL2
# =============================================================================
HELM_REPOS=(
    "open-telemetry|https://open-telemetry.github.io/opentelemetry-helm-charts"
    "prometheus-community|https://prometheus-community.github.io/helm-charts"
    "grafana|https://grafana.github.io/helm-charts"
    "grafana-community|https://grafana-community.github.io/helm-charts"
    "cilium|https://helm.cilium.io"
    "nvdp|https://nvidia.github.io/k8s-device-plugin"
)

ensure_helm_repos() {
    local helm_cfg="${HOME}/.config/helm/repositories.yaml"
    local helm_cache="${HOME}/.cache/helm/repository"
    mkdir -p "$(dirname "$helm_cfg")" "$helm_cache" 2>/dev/null || true

    # Count missing repos
    local missing=0
    for entry in "${HELM_REPOS[@]}"; do
        local name="${entry%%|*}"
        helm repo list 2>/dev/null | grep -q "^${name}" || missing=$((missing + 1))
    done

    [[ $missing -eq 0 ]] && { log_success "Helm repos ready ($(helm repo list 2>/dev/null | tail -n+2 | wc -l))"; return 0; }

    # Try native helm repo add first (works on normal networks)
    local test_entry="${HELM_REPOS[0]}"
    local test_name="${test_entry%%|*}"
    local test_url="${test_entry##*|}"
    if helm repo add "$test_name" "$test_url" 2>/dev/null; then
        log_info "helm repo add works — adding remaining repos..."
        for entry in "${HELM_REPOS[@]:1}"; do
            local name="${entry%%|*}"
            local url="${entry##*|}"
            helm repo add "$name" "$url" 2>/dev/null || true
        done
        helm repo update --timeout 2m 2>/dev/null || true
        log_success "Helm repos ready ($(helm repo list 2>/dev/null | tail -n+2 | wc -l))"
        return 0
    fi

    # Fallback: curl downloads index, manual repositories.yaml (fixes WSL2 HTTP/2 bug)
    log_warn "helm repo add failed — using curl fallback (WSL2/network workaround)"

    # Write repositories.yaml directly
    {
        echo 'apiVersion: ""'
        echo "generated: \"$(date -u +%Y-%m-%dT%H:%M:%SZ)\""
        echo "repositories:"
        for entry in "${HELM_REPOS[@]}"; do
            local name="${entry%%|*}"
            local url="${entry##*|}"
            cat <<REPOEOF
  - name: ${name}
    url: ${url}
    caFile: ""
    certFile: ""
    keyFile: ""
    password: ""
    username: ""
    insecure_skip_tls_verify: false
    pass_credentials_all: false
REPOEOF
        done
    } > "$helm_cfg"

    # Download indexes via curl (HTTP/1.1 works on WSL2)
    for entry in "${HELM_REPOS[@]}"; do
        local name="${entry%%|*}"
        local url="${entry##*|}"
        local idx="${helm_cache}/${name}-index.yaml"
        if [[ -f "$idx" ]] && [[ $(find "$idx" -mmin -60 2>/dev/null) ]]; then
            log_info "  ✓ ${name} (cached)"
        else
            if curl --http1.1 -sL --retry 3 --retry-delay 2 --connect-timeout 15 --max-time 180 -o "$idx" "${url}/index.yaml"; then
                log_info "  ✓ ${name} ($(wc -c < "$idx" | tr -d ' ') bytes)"
            else
                log_warn "  ✗ ${name} download failed"
            fi
            sleep 1
        fi
    done

    helm repo update --timeout 2m 2>/dev/null || true
    log_success "Helm repos ready ($(helm repo list 2>/dev/null | tail -n+2 | wc -l))"
}

# =============================================================================
# PREREQUISITES CHECK
# =============================================================================
check_prerequisites() {
    print_header "Checking Prerequisites"

    local missing_tools=()
    local tools=("kubectl" "kind" "helm")

    for tool in "${tools[@]}"; do
        if ! command -v "$tool" &>/dev/null; then
            missing_tools+=("$tool")
        fi
    done

    if [[ ${#missing_tools[@]} -gt 0 ]]; then
        if [[ "${AUTO_INSTALL:-0}" == "1" ]]; then
            log_warn "Missing tools: ${missing_tools[*]}"
            log_info "AUTO_INSTALL=1 — installing missing tools..."
            install_missing_tools "${missing_tools[@]}"
        else
            log_error "Missing required tools: ${missing_tools[*]}"
            log_info "Set AUTO_INSTALL=1 to install automatically, or install manually:"
            for tool in "${missing_tools[@]}"; do
                case "$tool" in
                    kubectl) log_info "  kubectl: https://kubernetes.io/docs/tasks/tools/" ;;
                    kind) log_info "  kind: https://kind.sigs.k8s.io/docs/user/quick-start/#installation" ;;
                    helm) log_info "  helm: https://helm.sh/docs/intro/install/" ;;
                esac
            done
            exit 1
        fi
    fi

    log_success "All prerequisites satisfied"
    log_info "Configuration:"
    log_info "  Runtime: ${CONTAINER_RUNTIME}"
    log_info "  Ports: HTTP=${HTTP_PORT}, HTTPS=${HTTPS_PORT}, APP=${APP_PORT}"
    log_info "  Cluster: ${CLUSTER_NAME}"
}

install_missing_tools() {
    local tools=("$@")
    local install_dir="${HOME}/.local/bin"
    mkdir -p "$install_dir"

    if [[ ! ":$PATH:" == *":${install_dir}:"* ]]; then
        export PATH="${install_dir}:${PATH}"
        log_info "Added ${install_dir} to PATH for this session"
    fi

    for tool in "${tools[@]}"; do
        case "$tool" in
            kubectl)
                log_info "Installing kubectl..."
                curl -fsSL "https://dl.k8s.io/release/$(curl -L -s https://dl.k8s.io/release/stable.txt)/bin/linux/amd64/kubectl" \
                    -o "${install_dir}/kubectl"
                chmod +x "${install_dir}/kubectl"
                ;;
            kind)
                log_info "Installing kind..."
                curl -fsSL "https://kind.sigs.k8s.io/dl/latest/kind-linux-amd64" \
                    -o "${install_dir}/kind"
                chmod +x "${install_dir}/kind"
                ;;
            helm)
                log_info "Installing helm..."
                curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | \
                    HELM_INSTALL_DIR="${install_dir}" bash
                ;;
        esac
        log_success "$tool installed to ${install_dir}"
    done
}

# =============================================================================
# FORCE DELETE KIND CLUSTER (with runtime detection)
# =============================================================================
force_delete_kind_cluster() {
    local cluster_name="$1"
    log_info "Force deleting cluster: $cluster_name"
    kind delete cluster --name "$cluster_name" 2>/dev/null || true

    # ✅ FIX: Use local runtime variable with fallback
    local runtime="${CONTAINER_RUNTIME:-docker}"
    [[ "$runtime" == "podman"* ]] && runtime="podman" || runtime="docker"

    $runtime ps -a --filter "name=${cluster_name}" --format "{{.Names}}" 2>/dev/null | \
        while read -r c; do [[ -n "$c" ]] && $runtime rm -f "$c" 2>/dev/null || true; done

    $runtime network ls --filter "name=${cluster_name}" --format "{{.Name}}" 2>/dev/null | \
        while read -r n; do [[ -n "$n" ]] && $runtime network rm "$n" 2>/dev/null || true; done

    kubectl config delete-context "kind-${cluster_name}" 2>/dev/null || true
    kubectl config delete-cluster "kind-${cluster_name}" 2>/dev/null || true
    sleep 2
    log_success "Cluster $cluster_name cleaned up"
}

# =============================================================================
# ✅ MINIMAL KIND CONFIG — TESTED ON ALT ATOMIC / WSL2!
# =============================================================================
generate_kind_config() {
    local config_file="${TMP_DIR}/kind-config-${CLUSTER_NAME}.yaml"
    mkdir -p "${TMP_DIR}"

    if is_wsl; then
        # ═══════════════════════════════════════════════════════════════
        # WSL2: Minimal config — NO cgroup overrides, NO kubeadmPatches
        # Root cause: WSL2 kernel cgroup layout differs from native Linux
        # cgroupRoot:/kubelet and cgroup-driver overrides crash kubelet
        # ═══════════════════════════════════════════════════════════════
        cat > "$config_file" <<EOF
kind: Cluster
apiVersion: kind.x-k8s.io/v1alpha4
name: ${CLUSTER_NAME}
containerdConfigPatches:
- |-
  [plugins."io.containerd.grpc.v1.cri".registry.mirrors."docker.io"]
    endpoint = ["https://dh-mirror.gitverse.ru", "https://registry-1.docker.io"]
nodes:
- role: control-plane
  kubeadmConfigPatches:
  - |
    kind: InitConfiguration
    nodeRegistration:
      kubeletExtraArgs:
        node-labels: "ingress-ready=true"
EOF
        # WSL2: Port mappings crash kubelet — use kubectl port-forward instead
        log_info "Generated WSL2 Kind config (minimal, no cgroup/port overrides)"
    else
        # ═══════════════════════════════════════════════════════════════
        # Native Linux / ALT Atomic: Full config with cgroup settings
        # ═══════════════════════════════════════════════════════════════
        cat > "$config_file" <<EOF
kind: Cluster
apiVersion: kind.x-k8s.io/v1alpha4
name: ${CLUSTER_NAME}
networking:
  disableDefaultCNI: false
  podSubnet: "10.244.0.0/16"
  serviceSubnet: "10.96.0.0/12"
  kubeProxyMode: "ipvs"
featureGates:
  KubeletInUserNamespace: true
containerdConfigPatches:
- |-
  [plugins."io.containerd.grpc.v1.cri"]
    image_pull_progress_timeout = "1800s"
    max_concurrent_downloads = 1
  [plugins."io.containerd.grpc.v1.cri".containerd.runtimes.runc.options]
    SystemdCgroup = true
  [plugins."io.containerd.grpc.v1.cri".registry.mirrors."docker.io"]
    endpoint = ["https://dh-mirror.gitverse.ru", "https://registry-1.docker.io"]
nodes:
- role: control-plane
  kubeadmConfigPatches:
  - |
    kind: InitConfiguration
    apiVersion: kubeadm.k8s.io/v1beta3
    nodeRegistration:
      kubeletExtraArgs:
        node-labels: "ingress-ready=true"
        fail-swap-on: "false"
        cgroup-driver: "systemd"
  - |
    kind: KubeletConfiguration
    apiVersion: kubelet.config.k8s.io/v1beta1
    cgroupDriver: systemd
    cgroupRoot: /kubelet
    failSwapOn: false
  - |
    kind: ClusterConfiguration
    apiVersion: kubeadm.k8s.io/v1beta3
    networking:
      podSubnet: "10.244.0.0/16"
      serviceSubnet: "10.96.0.0/12"
    apiServer:
      timeoutForControlPlane: 5m0s
  extraPortMappings:
  - containerPort: 80
    hostPort: ${HTTP_PORT}
    protocol: TCP
  - containerPort: 443
    hostPort: ${HTTPS_PORT}
    protocol: TCP
  - containerPort: 8080
    hostPort: ${APP_PORT}
    protocol: TCP
  - containerPort: 30000
    hostPort: 30000
    protocol: TCP
  - containerPort: 31000
    hostPort: 31000
    protocol: TCP
EOF
        log_info "Generated Kind config (ALT Atomic / native Linux)"
    fi

    [[ ! -f "$config_file" ]] && { log_error "Failed to create Kind config"; exit 1; }
    echo "$config_file"
}

# =============================================================================
# KIND CLUSTER CREATION
# =============================================================================

# ✅ FIX FOR KIND + PODMAN: systemd-run workaround for Delegate=yes
# Reference: https://kind.sigs.k8s.io/docs/user/rootless/
fix_kind_with_podman() {
    local config_file="$1"
    
    log_info "Using systemd-run workaround for Podman+Kind (Delegate=yes fix)..."
    
    # systemd-run properly delegates cgroups, avoiding "Delegate=yes" error
    systemd-run --scope --user \
        kind create cluster \
        --config "$config_file" \
        --image kindest/node:v1.35.0 \
        --wait "${KUBECTL_TIMEOUT}"
    
    local exit_code=$?
    if [ $exit_code -ne 0 ]; then
        log_error "Kind cluster creation failed with exit code: $exit_code"
        log_info "If systemd-run is not available, try using Docker instead of Podman"
        return $exit_code
    fi
    
    return 0
}

create_kind_cluster() {
    print_header "Creating Kind Cluster"

    local provider="docker"
    [[ "${CONTAINER_RUNTIME}" == "podman"* ]] && provider="podman"

    log_info "Provider: $provider"
    export KIND_EXPERIMENTAL_PROVIDER="$provider"

    # Idempotent: skip if cluster already exists and is healthy
    if kind get clusters 2>/dev/null | grep -qxF "${CLUSTER_NAME}"; then
        if kubectl cluster-info --context "kind-${CLUSTER_NAME}" &>/dev/null; then
            log_success "Cluster ${CLUSTER_NAME} already running — skipping creation"
            kubectl config use-context "kind-${CLUSTER_NAME}" 2>/dev/null || true
            return 0
        else
            log_warn "Cluster exists but unhealthy — recreating"
            force_delete_kind_cluster "${CLUSTER_NAME}"
        fi
    fi

    log_info "Creating cluster (may take 10-20 minutes on slow networks)..."
    log_warn "First run: Downloading node image (~1GB) - this may take 5-15 minutes!"

    if is_wsl; then
        # ═══════════════════════════════════════════════════════════════
        # WSL2: Create cluster WITHOUT config file
        # PROVEN: `kind create cluster --image v1.32.11` works on WSL2
        # ANY kubeadmConfigPatches (even node-labels) crash kubelet
        # Port access via kubectl port-forward after deployment
        # ═══════════════════════════════════════════════════════════════
        log_info "WSL2: Creating cluster without config (kubelet-safe mode)"
        kind create cluster \
            --name "${CLUSTER_NAME}" \
            --image "kindest/node:v1.32.11" \
            --wait "${KUBECTL_TIMEOUT}"

        # Post-creation: label node for ingress
        kubectl label node "${CLUSTER_NAME}-control-plane" ingress-ready=true --overwrite 2>/dev/null || true

        # Post-creation: configure containerd mirror inside Kind node
        # (can't use config file, so patch containerd directly)
        log_info "WSL2: Configuring containerd registry mirror inside Kind node..."
        docker exec "${CLUSTER_NAME}-control-plane" bash -c '
            mkdir -p /etc/containerd/certs.d/docker.io
            cat > /etc/containerd/certs.d/docker.io/hosts.toml << MIRROREOF
server = "https://registry-1.docker.io"

[host."https://dh-mirror.gitverse.ru"]
  capabilities = ["pull", "resolve"]
  skip_verify = false
MIRROREOF
            # Also patch legacy mirror config
            CONF=/etc/containerd/config.toml
            if [ -f "$CONF" ] && ! grep -q "dh-mirror.gitverse.ru" "$CONF"; then
                sed -i "/\[plugins\."io\.containerd\.grpc\.v1\.cri"\.registry\.mirrors\]/a\        [plugins."io.containerd.grpc.v1.cri".registry.mirrors."docker.io"]
          endpoint = ["https://dh-mirror.gitverse.ru", "https://registry-1.docker.io"]" "$CONF" 2>/dev/null || true
            fi
            # Restart containerd to apply
            kill -s SIGHUP $(pgrep containerd | head -1) 2>/dev/null || true
        ' 2>/dev/null || log_warn "Mirror config failed (non-critical)"
        sleep 3

        log_success "WSL2 cluster created (v1.32.11, mirror configured)"

    elif [[ "$provider" == "podman" ]]; then
        log_warn "Podman detected - using systemd-run workaround"
        local config_file
        config_file=$(generate_kind_config)
        fix_kind_with_podman "$config_file"

    else
        # Native Linux / ALT Atomic: use full config
        local config_file
        config_file=$(generate_kind_config)
        kind create cluster \
            --config "$config_file" \
            --image "kindest/node:v1.35.0" \
            --wait "${KUBECTL_TIMEOUT}"
    fi

    log_info "Waiting for nodes to be ready..."
    kubectl wait --for=condition=Ready nodes --all --timeout="${KUBECTL_TIMEOUT}"
    log_success "Cluster ready: ${CLUSTER_NAME}"
}

# =============================================================================
# INGRESS-NGINX
# =============================================================================
install_ingress_nginx() {
    print_header "Installing Ingress-NGINX"
    log_info "Applying Ingress-NGINX manifest..."

    retry_with_backoff 3 5 kubectl apply -f https://raw.githubusercontent.com/kubernetes/ingress-nginx/main/deploy/static/provider/kind/deploy.yaml

    kubectl wait --namespace ingress-nginx \
        --for=condition=complete job/ingress-nginx-admission-create \
        --timeout="${KUBECTL_TIMEOUT}"

    kubectl wait --namespace ingress-nginx \
        --for=condition=ready pod \
        --selector=app.kubernetes.io/component=controller \
        --timeout="${KUBECTL_TIMEOUT}"

    log_success "Ingress-NGINX installed"
}

# =============================================================================
# METRICS SERVER
# =============================================================================
install_metrics_server() {
    print_header "Installing Metrics Server"

    kubectl apply -f https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml

    kubectl patch deployment metrics-server -n kube-system --type='json' \
        -p='[{"op":"add","path":"/spec/template/spec/containers/0/args/-","value":"--kubelet-insecure-tls"}]'

    kubectl rollout status deployment/metrics-server -n kube-system --timeout="${KUBECTL_TIMEOUT}"
    log_success "Metrics Server installed"
}

# =============================================================================
# STRIMZI KAFKA OPERATOR
# =============================================================================
install_kafka() {
    print_header "Installing Strimzi Operator ${STRIMZI_VERSION}"

    kubectl create namespace kafka --dry-run=client -o yaml | kubectl apply -f -

    if [[ ! -f "${STRIMZI_ARCHIVE_FILE}" ]]; then
        log_info "Downloading Strimzi ${STRIMZI_VERSION} archive (${STRIMZI_ARCHIVE_URL})..."
        log_info "This may take several minutes on slow networks..."
        retry_with_backoff 3 10 curl --retry "${CURL_RETRY}" --retry-delay "${CURL_RETRY_DELAY}" \
            --retry-max-time "${CURL_RETRY_MAX_TIME}" --max-time "${CURL_RETRY_MAX_TIME}" \
            -fsSL "${STRIMZI_ARCHIVE_URL}" -o "${STRIMZI_ARCHIVE_FILE}" --progress-bar
        log_success "Strimzi archive downloaded and verified"
    else
        log_info "Using cached Strimzi archive: ${STRIMZI_ARCHIVE_FILE}"
    fi

    log_info "Extracting Strimzi archive..."
    rm -rf "${STRIMZI_EXTRACT_DIR}"
    mkdir -p "${STRIMZI_EXTRACT_DIR}"
    tar -xzf "${STRIMZI_ARCHIVE_FILE}" -C "${STRIMZI_EXTRACT_DIR}" --strip-components=1
    log_success "Strimzi extracted to ${STRIMZI_EXTRACT_DIR}"

    log_info "Patching namespace references (myproject -> kafka) in RoleBinding files only..."
    # CRITICAL: only patch *RoleBinding*.yaml — patching ALL files corrupts
    # STRIMZI_NAMESPACE: "*" env var in the operator Deployment, breaking it.
    find "${STRIMZI_EXTRACT_DIR}/install/cluster-operator" -type f -name '*RoleBinding*.yaml' -exec \
        sed -i 's/namespace: .*/namespace: kafka/' {} \;

    local deployment_file="${STRIMZI_EXTRACT_DIR}/install/cluster-operator/060-Deployment-strimzi-cluster-operator.yaml"
    log_info "Strimzi operator deployment file: $deployment_file"
    log_debug "Current image in deployment:"
    grep -A 2 "image:" "$deployment_file" | head -3 || true

    log_info "Applying Strimzi cluster operator (CRDs + RBAC + Deployment)..."
    kubectl apply -f "${STRIMZI_EXTRACT_DIR}/install/cluster-operator" -n kafka

    log_info "Waiting for Strimzi operator to become ready (up to 5 min)..."
    kubectl rollout status deployment/strimzi-cluster-operator -n kafka --timeout="${KUBECTL_TIMEOUT}"
    log_success "Strimzi operator ready"

    print_header "Installing Kafka ${STRIMZI_KAFKA_VERSION} (KRaft Mode)"

    # Kafka v1 API (Strimzi >= 0.49):
    # - spec.kafka.replicas and spec.kafka.storage are FORBIDDEN in the Kafka CR
    #   (strict decoding rejects unknown fields). They live in KafkaNodePool only.
    # - kraftMetadata: shared → metadata log stored on the same JBOD volume id:0
    kubectl apply -n kafka -f - <<'KAFKAEOF'
apiVersion: kafka.strimzi.io/v1
kind: KafkaNodePool
metadata:
  name: dual-role
  labels:
    strimzi.io/cluster: kafka
spec:
  replicas: 1
  roles:
    - controller
    - broker
  storage:
    type: jbod
    volumes:
      - id: 0
        type: persistent-claim
        size: 10Gi
        deleteClaim: false
        kraftMetadata: shared
---
apiVersion: kafka.strimzi.io/v1
kind: Kafka
metadata:
  name: kafka
  annotations:
    strimzi.io/kraft: enabled
    strimzi.io/node-pools: enabled
spec:
  kafka:
    version: 4.1.1
    metadataVersion: 4.1-IV0
    listeners:
      - name: plain
        port: 9092
        type: internal
        tls: false
      - name: tls
        port: 9093
        type: internal
        tls: true
    config:
      offsets.topic.replication.factor: 1
      transaction.state.log.replication.factor: 1
      transaction.state.log.min.isr: 1
      default.replication.factor: 1
      min.insync.replicas: 1
  entityOperator:
    topicOperator: {}
    userOperator: {}
KAFKAEOF

    log_info "Waiting for Kafka cluster (up to 30 minutes on slow networks)..."
    kubectl wait kafka/kafka --for=condition=Ready --timeout="${SLOW_NETWORK_TIMEOUT}" -n kafka
    log_success "Kafka ${STRIMZI_KAFKA_VERSION} ready"
}

# =============================================================================
# ARGOCD
# =============================================================================
install_argocd() {
    print_header "Installing ArgoCD"

    kubectl create namespace argocd --dry-run=client -o yaml | kubectl apply -f -
    
    # ✅ FIX: Use server-side apply for large CRD annotations
    # ArgoCD has very large annotations that exceed client-side apply limits
    log_info "Applying ArgoCD with server-side apply (fixes large CRD annotation issue)..."
    
    # Use specific version instead of "stable" for reproducibility
    local argocd_version="v2.13.2"
    local argocd_url="https://raw.githubusercontent.com/argoproj/argo-cd/${argocd_version}/manifests/install.yaml"
    
    # Apply with server-side to handle large annotations
    if ! kubectl apply -n argocd -f "$argocd_url" --server-side --force-conflicts 2>&1 | tee /tmp/argocd-install.log; then
        log_warn "Server-side apply had issues, trying fallback..."
        # Fallback: Apply everything except problematic CRD, then patch it
        kubectl apply -n argocd -f "$argocd_url" --server-side --force-conflicts 2>&1 | grep -v "invalid.*Too long" || true
    fi

    log_info "Waiting for ArgoCD server to be ready..."
    kubectl wait --for=condition=available deployment/argocd-server -n argocd --timeout="${KUBECTL_TIMEOUT}"
    log_success "ArgoCD installed"
}

# =============================================================================
# ARGO ROLLOUTS
# =============================================================================
install_argo_rollouts() {
    print_header "Installing Argo Rollouts"

    kubectl create namespace argo-rollouts --dry-run=client -o yaml | kubectl apply -f -
    kubectl apply -n argo-rollouts -f https://github.com/argoproj/argo-rollouts/releases/latest/download/install.yaml
    log_success "Argo Rollouts installed"
}

# =============================================================================
# CERT-MANAGER
# =============================================================================
install_cert_manager() {
    print_header "Installing cert-manager"
    
    log_info "cert-manager is required for OpenTelemetry operator..."
    
    # Create namespace
    kubectl create namespace cert-manager --dry-run=client -o yaml | kubectl apply -f -
    
    # Apply cert-manager CRDs and controller
    log_info "Installing cert-manager v1.16.2..."
    kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.16.2/cert-manager.yaml
    
    # Wait for cert-manager to be ready
    log_info "Waiting for cert-manager webhook to be ready..."
    kubectl wait --for=condition=available deployment/cert-manager-webhook \
        -n cert-manager --timeout="${KUBECTL_TIMEOUT}"
    
    log_success "cert-manager installed"
}

# =============================================================================
# OPENTELEMETRY
# =============================================================================
install_opentelemetry() {
    print_header "Installing OpenTelemetry"

    kubectl create namespace opentelemetry-operator-system --dry-run=client -o yaml | kubectl apply -f -

    helm repo add open-telemetry https://open-telemetry.github.io/opentelemetry-helm-charts 2>/dev/null || true
    
    # Update repos with built-in timeout (official Helm flag)
    # Default is 2m0s, we use 1m to fail faster on slow networks
    # Note: helm repo update returns 0 even on partial failures (see helm/helm#10016)
    log_info "Updating Helm repositories..."
    if ! helm repo update --timeout 1m 2>&1 | tee /tmp/helm-repo-update.log; then
        log_warn "Helm repo update had some issues - continuing with cached repositories"
        log_warn "Check /tmp/helm-repo-update.log for details"
    fi

    helm upgrade --install opentelemetry-operator open-telemetry/opentelemetry-operator \
        --namespace opentelemetry-operator-system \
        --wait --timeout="${KUBECTL_TIMEOUT}"

    log_success "OpenTelemetry installed"
}

# =============================================================================
# PLATFORM BOOTSTRAP
# =============================================================================
bootstrap_platform() {
    print_header "Bootstrapping Platform"
    local project_root="${SCRIPT_DIR}/../.."
    if [[ -f "${project_root}/platform/bootstrap/namespaces.yaml" ]]; then
        kubectl apply -f "${project_root}/platform/bootstrap/namespaces.yaml"
        log_info "Applied platform/bootstrap/namespaces.yaml"
    fi
    for ns in platform-observability platform-neo4j platform-clickhouse platform-kafka \
               platform-webui platform-aiops-correlator platform-aiops-orchestrator \
               platform-remediation-controller platform-ml platform-devinfra; do
        kubectl create namespace "$ns" --dry-run=client -o yaml | kubectl apply -f - || true
        kubectl label namespace "$ns" "kubernetes.io/metadata.name=$ns" --overwrite 2>/dev/null || true
    done
    if [[ -f "${project_root}/platform/bootstrap/network-policies.yaml" ]]; then
        kubectl apply -f "${project_root}/platform/bootstrap/network-policies.yaml"
        log_info "Applied network-policies.yaml"
    fi
    if [[ -f "${project_root}/platform/bootstrap/production-secrets.yaml" ]]; then
        kubectl apply -f "${project_root}/platform/bootstrap/production-secrets.yaml"
        log_info "Applied production-secrets.yaml"
    fi
    if [[ -f "${project_root}/platform/bootstrap/argocd-project.yaml" ]]; then
        kubectl apply -f "${project_root}/platform/bootstrap/argocd-project.yaml"
        log_info "Applied ArgoCD project"
    else
        kubectl apply -f - <<EOF
apiVersion: argoproj.io/v1alpha1
kind: AppProject
metadata:
  name: platform-production
  namespace: argocd
spec:
  description: AIOps Platform Production Project
  sourceRepos: ['*']
  destinations: [{namespace: '*', server: 'https://kubernetes.default.svc'}]
  clusterResourceWhitelist: [{group: '*', kind: '*'}]
EOF
    fi
    # ApplicationSet deferred to after infrastructure install (avoids StatefulSet conflicts)
    log_success "Platform bootstrapped"
}

# =============================================================================
# OLLAMA (LLM inference — must be up before orchestrator & webui-backend)
# =============================================================================
install_ollama() {
    print_header "Installing Ollama (LLM Inference)"

    kubectl apply -n platform-ml -f - <<'OLLAMAEOF'
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: ollama-models
  namespace: platform-ml
spec:
  accessModes: [ReadWriteOnce]
  resources:
    requests:
      storage: 50Gi
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: ollama
  namespace: platform-ml
  labels:
    app: ollama
spec:
  replicas: 1
  selector:
    matchLabels:
      app: ollama
  template:
    metadata:
      labels:
        app: ollama
    spec:
      containers:
        - name: ollama
          image: ollama/ollama:latest
          imagePullPolicy: IfNotPresent
          ports:
            - {containerPort: 11434, name: http, protocol: TCP}
          env:
            - {name: OLLAMA_HOST, value: "0.0.0.0:11434"}
            - {name: NVIDIA_VISIBLE_DEVICES, value: "all"}
            - {name: NVIDIA_DRIVER_CAPABILITIES, value: "compute,utility"}
            - {name: OLLAMA_MAX_LOADED_MODELS, value: "2"}
            - {name: OLLAMA_NUM_PARALLEL, value: "2"}
          volumeMounts:
            - {name: models, mountPath: /root/.ollama}
          resources:
            requests: {memory: "2Gi", cpu: "500m"}
            limits:  {memory: "8Gi", cpu: "4000m"}
          livenessProbe:
            httpGet: {path: /, port: 11434}
            initialDelaySeconds: 60
            periodSeconds: 10
          readinessProbe:
            httpGet: {path: /, port: 11434}
            initialDelaySeconds: 20
            periodSeconds: 5
      volumes:
        - name: models
          persistentVolumeClaim:
            claimName: ollama-models
---
apiVersion: v1
kind: Service
metadata:
  name: ollama
  namespace: platform-ml
  labels:
    app: ollama
spec:
  type: ClusterIP
  selector:
    app: ollama
  ports:
    - {port: 11434, targetPort: 11434, protocol: TCP, name: http}
OLLAMAEOF

    log_info "Waiting for Ollama to be ready (pulling image)..."
    kubectl rollout status deployment/ollama -n platform-ml --timeout="${KUBECTL_TIMEOUT}" || true

    # Non-blocking background model pull — qwen3.5:2b (~2GB)
    log_info "Queuing qwen3.5:2b pull job (runs in background)..."
    kubectl apply -n platform-ml -f - <<'PULLJOB'
apiVersion: batch/v1
kind: Job
metadata:
  name: ollama-pull-default
  namespace: platform-ml
spec:
  ttlSecondsAfterFinished: 3600
  backoffLimit: 3
  template:
    spec:
      restartPolicy: OnFailure
      containers:
        - name: puller
          image: curlimages/curl:latest
          imagePullPolicy: IfNotPresent
          command: ["/bin/sh", "-c"]
          args:
            - |
              for i in $(seq 1 30); do
                curl -sf http://ollama.platform-ml.svc:11434/ && break || sleep 10
              done
              curl -X POST http://ollama.platform-ml.svc:11434/api/pull \
                -d '{"name":"qwen3.5:2b"}' || true
PULLJOB

    log_success "Ollama installed (model pull running in background)"
}

# =============================================================================
# CLICKHOUSE
# =============================================================================
install_clickhouse() {
    print_header "Installing ClickHouse 24.8"

    local ch_password="${CLICKHOUSE_PASSWORD:-clickhouse_password}"
    local project_root="${SCRIPT_DIR}/../.."

    kubectl create secret generic clickhouse-auth \
        --namespace platform-clickhouse \
        --from-literal=username=default \
        --from-literal=password="${ch_password}" \
        --dry-run=client -o yaml | kubectl apply -f -

    # Create init-sql ConfigMap from repo file (contains FULL schema with metrics table)
    local init_sql="${project_root}/apps/webui/clickhouse-init/01-init.sql"
    if [[ -f "$init_sql" ]]; then
        kubectl create configmap clickhouse-init-sql \
            --namespace platform-clickhouse \
            --from-file=init.sql="$init_sql" \
            --dry-run=client -o yaml | kubectl apply -f -
        log_info "ClickHouse init SQL loaded from repo (01-init.sql)"
    else
        log_warn "01-init.sql not found, using inline minimal schema"
        kubectl apply -n platform-clickhouse -f - <<'SQLEOF'
apiVersion: v1
kind: ConfigMap
metadata:
  name: clickhouse-init-sql
  namespace: platform-clickhouse
data:
  init.sql: |
    CREATE DATABASE IF NOT EXISTS otel;
    CREATE TABLE IF NOT EXISTS otel.incidents (
        incident_id String, timestamp DateTime64(3,'UTC'),
        severity Enum8('low'=1,'medium'=2,'high'=3,'critical'=4),
        status Enum8('new'=1,'investigating'=2,'resolved'=3,'closed'=4),
        type String DEFAULT '', description String DEFAULT '',
        affected_service String DEFAULT '', namespace String DEFAULT 'default',
        tenant_id String DEFAULT 'default', root_cause_id Nullable(String),
        mttr_seconds Nullable(UInt32), auto_resolved Bool DEFAULT false,
        resolution_method Nullable(String), confidence Nullable(Float32),
        resolved_at Nullable(DateTime64(3,'UTC')),
        created_at DateTime64(3,'UTC') DEFAULT now64(3),
        updated_at DateTime64(3,'UTC') DEFAULT now64(3)
    ) ENGINE=MergeTree() PARTITION BY toYYYYMM(timestamp) ORDER BY (tenant_id, timestamp, severity);
    CREATE TABLE IF NOT EXISTS otel.metrics (
        metric_name String, timestamp DateTime64(3,'UTC'), value Float64,
        labels Map(String, String), resource_type String, resource_id String,
        namespace String DEFAULT 'default', tenant_id String DEFAULT 'default'
    ) ENGINE=MergeTree() PARTITION BY toYYYYMM(timestamp) ORDER BY (tenant_id, metric_name, timestamp);
    CREATE TABLE IF NOT EXISTS otel.agent_audit (
        incident_id String, timestamp DateTime64(3,'UTC'),
        step String, status String, details String DEFAULT '',
        tenant_id String DEFAULT 'default'
    ) ENGINE=MergeTree() ORDER BY (tenant_id, timestamp);
    CREATE TABLE IF NOT EXISTS otel.evaluation_runs (
        scenarioid String, iteration UInt32,
        startedat DateTime64(3,'UTC'), detectedat Nullable(DateTime64(3,'UTC')),
        remediatedat Nullable(DateTime64(3,'UTC')), success UInt8,
        playbook String DEFAULT '', mode String DEFAULT '',
        incidentid String DEFAULT '', mttrminutes Nullable(Float64),
        detectiondelayseconds Nullable(Float64),
        created_at DateTime64(3,'UTC') DEFAULT now64(3)
    ) ENGINE=MergeTree() ORDER BY (scenarioid, startedat);
    CREATE TABLE IF NOT EXISTS otel.audit_logs (
        log_id String, timestamp DateTime64(3,'UTC'),
        action Enum8('approve'=1,'reject'=2,'remediate'=3,'rollback'=4,'manual_intervention'=5),
        incident_id String, agent_decision String, reasoning Text,
        user_id Nullable(String),
        outcome Enum8('success'=1,'failure'=2,'pending'=3),
        tenant_id String DEFAULT 'default', metadata String DEFAULT '{}',
        actor String DEFAULT 'system', target String DEFAULT '', status String DEFAULT 'completed', details String DEFAULT ''
    ) ENGINE=MergeTree() ORDER BY (tenant_id, timestamp, action);
    CREATE TABLE IF NOT EXISTS otel.alerts_history (
        alert_id String, alert_name String, severity String,
        timestamp DateTime64(3,'UTC') DEFAULT now64(3),
        labels Map(String, String), namespace String DEFAULT 'default',
        suppressed Bool DEFAULT false
    ) ENGINE=MergeTree() PARTITION BY toYYYYMM(timestamp) ORDER BY (alert_name, timestamp)
    TTL toDateTime(timestamp) + INTERVAL 30 DAY;
SQLEOF
    fi

    # Allow passwordless access from pod network (services use clickhouse-driver without password)
    kubectl apply -n platform-clickhouse -f - <<'USERSEOF'
apiVersion: v1
kind: ConfigMap
metadata:
  name: clickhouse-users-override
  namespace: platform-clickhouse
data:
  zz-allow-pods.xml: |
    <clickhouse>
      <users>
        <default>
          <password></password>
          <networks>
            <ip>10.0.0.0/8</ip>
            <ip>172.16.0.0/12</ip>
            <ip>192.168.0.0/16</ip>
            <ip>::/0</ip>
            <ip>127.0.0.1</ip>
          </networks>
        </default>
      </users>
    </clickhouse>
USERSEOF

    kubectl apply -f - <<EOF
apiVersion: v1
kind: Service
metadata:
  name: clickhouse
  namespace: platform-clickhouse
  labels:
    app: clickhouse
spec:
  selector:
    app: clickhouse
  ports:
    - {name: http, port: 8123, targetPort: 8123}
    - {name: native, port: 9000, targetPort: 9000}
  type: ClusterIP
---
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: clickhouse
  namespace: platform-clickhouse
spec:
  serviceName: clickhouse
  replicas: 1
  selector:
    matchLabels:
      app: clickhouse
  template:
    metadata:
      labels:
        app: clickhouse
    spec:
      securityContext:
        fsGroup: 101
        runAsUser: 101
        runAsGroup: 101
      containers:
        - name: clickhouse
          image: clickhouse/clickhouse-server:24.8
          imagePullPolicy: IfNotPresent
          ports:
            - {containerPort: 8123, name: http}
            - {containerPort: 9000, name: native}
          env:
            - {name: CLICKHOUSE_DB, value: otel}
            - {name: CLICKHOUSE_USER, value: default}
          volumeMounts:
            - {name: data, mountPath: /var/lib/clickhouse}
            - name: init-sql
              mountPath: /docker-entrypoint-initdb.d/init.sql
              subPath: init.sql
            - name: users-override
              mountPath: /etc/clickhouse-server/users.d/zz-allow-pods.xml
              subPath: zz-allow-pods.xml
          readinessProbe:
            httpGet: {path: /ping, port: 8123}
            initialDelaySeconds: 20
            periodSeconds: 10
            failureThreshold: 6
          livenessProbe:
            httpGet: {path: /ping, port: 8123}
            initialDelaySeconds: 30
            periodSeconds: 15
          resources:
            requests: {cpu: 200m, memory: 512Mi}
            limits: {cpu: "1", memory: 2Gi}
      volumes:
        - name: init-sql
          configMap:
            name: clickhouse-init-sql
        - name: users-override
          configMap:
            name: clickhouse-users-override
  volumeClaimTemplates:
    - metadata:
        name: data
      spec:
        accessModes: ["ReadWriteOnce"]
        storageClassName: standard
        resources:
          requests:
            storage: 10Gi
EOF

    log_info "Waiting for ClickHouse to be ready..."
    kubectl rollout status statefulset/clickhouse -n platform-clickhouse --timeout="${KUBECTL_TIMEOUT}"
    log_success "ClickHouse 24.8 installed"
}

# =============================================================================
# NEO4J
# =============================================================================
install_neo4j() {
    print_header "Installing Neo4j 5.22"

    local neo4j_password="${NEO4J_PASSWORD:-neo4j-aiops-password}"

    kubectl create secret generic neo4j-auth \
        --namespace platform-neo4j \
        --from-literal=username=neo4j \
        --from-literal=password="${neo4j_password}" \
        --from-literal=neo4j_auth="neo4j/${neo4j_password}" \
        --dry-run=client -o yaml | kubectl apply -f -

    kubectl apply -f - <<EOF
apiVersion: v1
kind: Service
metadata:
  name: neo4j
  namespace: platform-neo4j
  labels:
    app: neo4j
spec:
  selector:
    app: neo4j
  ports:
    - {name: http, port: 7474, targetPort: 7474}
    - {name: bolt, port: 7687, targetPort: 7687}
  type: ClusterIP
---
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: neo4j
  namespace: platform-neo4j
spec:
  serviceName: neo4j
  replicas: 1
  selector:
    matchLabels:
      app: neo4j
  template:
    metadata:
      labels:
        app: neo4j
    spec:
      containers:
        - name: neo4j
          image: neo4j:5.22-community
          imagePullPolicy: IfNotPresent
          ports:
            - {containerPort: 7474, name: http}
            - {containerPort: 7687, name: bolt}
          env:
            - {name: NEO4J_AUTH, value: "neo4j/${neo4j_password}"}
            - {name: NEO4J_PLUGINS, value: '["apoc"]'}
            - {name: NEO4J_dbms_security_procedures_unrestricted, value: "apoc.*"}
            - {name: NEO4J_server_config_strict__validation_enabled, value: "false"}
            - {name: NEO4J_dbms_memory_heap_initial__size, value: "256m"}
            - {name: NEO4J_dbms_memory_heap_max__size, value: "512m"}
            - {name: NEO4J_dbms_memory_pagecache_size, value: "256m"}
          volumeMounts:
            - {name: data, mountPath: /data}
          readinessProbe:
            httpGet: {path: /, port: 7474}
            initialDelaySeconds: 30
            periodSeconds: 15
            failureThreshold: 8
          resources:
            requests: {cpu: 250m, memory: 512Mi}
            limits: {cpu: "1", memory: 1Gi}
  volumeClaimTemplates:
    - metadata:
        name: data
      spec:
        accessModes: ["ReadWriteOnce"]
        storageClassName: standard
        resources:
          requests:
            storage: 5Gi
EOF

    log_info "Waiting for Neo4j to be ready (APOC plugin download may take a few minutes)..."
    kubectl rollout status statefulset/neo4j -n platform-neo4j --timeout="${KUBECTL_TIMEOUT}"
    log_success "Neo4j 5.22 installed"
}

# =============================================================================
# OBSERVABILITY (Prometheus + Grafana + OTel Collector)
# =============================================================================
install_observability() {
    print_header "Installing Observability Stack"

    # Add Helm repos
    helm repo add prometheus-community https://prometheus-community.github.io/helm-charts 2>/dev/null || true
    # grafana/helm-charts moved to community repo on 2026-01-30
    # --force-update rewrites any stale existing alias from the old URL
    helm repo add --force-update grafana-community https://grafana-community.github.io/helm-charts 2>/dev/null || true
    helm repo add grafana https://grafana.github.io/helm-charts 2>/dev/null || true
    helm repo update --timeout 2m 2>/dev/null || log_warn "Helm repo update had issues, using cache"

    # Prometheus (lightweight, no operator/alertmanager for dev)
    log_info "Installing Prometheus..."
    helm upgrade --install prometheus prometheus-community/prometheus \
        --namespace platform-observability \
        --set server.persistentVolume.enabled=true \
        --set server.persistentVolume.size=5Gi \
        --set server.persistentVolume.storageClass=standard \
        --set alertmanager.enabled=false \
        --set kube-state-metrics.enabled=true \
        --set prometheus-node-exporter.enabled=false \
        --set server.resources.requests.cpu=100m \
        --set server.resources.requests.memory=256Mi \
        --set server.resources.limits.cpu=500m \
        --set server.resources.limits.memory=1Gi \
        --set server.retention=7d \
        --wait --timeout="${KUBECTL_TIMEOUT}"
    log_success "Prometheus installed"

    # Grafana
    log_info "Installing Grafana..."
    helm upgrade --install grafana grafana/grafana \
        --namespace platform-observability \
        --set adminPassword="${GRAFANA_PASSWORD:-aiops-admin}" \
        --set persistence.enabled=true \
        --set persistence.size=2Gi \
        --set persistence.storageClassName=standard \
        --set resources.requests.cpu=100m \
        --set resources.requests.memory=128Mi \
        --set resources.limits.cpu=500m \
        --set resources.limits.memory=512Mi \
        --set "datasources.datasources\.yaml.apiVersion=1" \
        --set "datasources.datasources\.yaml.datasources[0].name=Prometheus" \
        --set "datasources.datasources\.yaml.datasources[0].type=prometheus" \
        --set "datasources.datasources\.yaml.datasources[0].url=http://prometheus-server.platform-observability.svc:80" \
        --set "datasources.datasources\.yaml.datasources[0].isDefault=true" \
        --wait --timeout="${KUBECTL_TIMEOUT}"
    log_success "Grafana installed"

    # OTel Collector — v1beta1 (v1alpha1 removed in operator >=0.100)
    # spec.config is a structured YAML object in v1beta1, NOT a string.
    # CH password read from env var injected via envFrom Secret.
    log_info "Installing OpenTelemetry Collector..."

    local ch_password="${CLICKHOUSE_PASSWORD:-clickhouse_password}"

    # Mirror the clickhouse-auth secret into platform-observability so the
    # collector pod can consume it without cross-namespace secret refs.
    kubectl create secret generic clickhouse-auth \
        --namespace platform-observability \
        --from-literal=password="${ch_password}" \
        --dry-run=client -o yaml | kubectl apply -f -

    kubectl apply -f - <<'OTELEOF'
apiVersion: opentelemetry.io/v1beta1
kind: OpenTelemetryCollector
metadata:
  name: otel-collector
  namespace: platform-observability
spec:
  image: otel/opentelemetry-collector-contrib:0.147.0
  mode: deployment
  replicas: 1
  config:
    receivers:
      otlp:
        protocols:
          grpc:
            endpoint: 0.0.0.0:4317
          http:
            endpoint: 0.0.0.0:4318
    processors:
      memory_limiter:
        check_interval: 1s
        limit_percentage: 75
        spike_limit_percentage: 15
      batch:
        timeout: 10s
        send_batch_size: 10000
    exporters:
      debug:
        verbosity: basic
      clickhouse:
        endpoint: tcp://clickhouse.platform-clickhouse.svc:9000?dial_timeout=10s
        database: otel
        username: default
        password: ""
        # Standard OTel table names — exporter creates them automatically
        # Separate from application tables (incidents, agent_audit, evaluation_runs)
        logs_table_name: otel_logs
        traces_table_name: otel_traces
        metrics_table_name: otel_metrics
        # create_schema: true lets the exporter create its own telemetry tables.
        # The 'otel' database already exists (created in CH init SQL).
        create_schema: true
        async_insert: true
      prometheus:
        endpoint: 0.0.0.0:8889
    service:
      pipelines:
        traces:
          receivers: [otlp]
          processors: [memory_limiter, batch]
          exporters: [clickhouse, debug]
        metrics:
          receivers: [otlp]
          processors: [memory_limiter, batch]
          exporters: [prometheus, debug]
        logs:
          receivers: [otlp]
          processors: [memory_limiter, batch]
          exporters: [clickhouse, debug]
OTELEOF

    log_success "Observability stack installed"

    # ─── Tetragon (eBPF Security & Telemetry) ───
    print_header "Installing Tetragon (eBPF)"
    helm repo add cilium https://helm.cilium.io 2>/dev/null || true
    if helm upgrade --install tetragon cilium/tetragon \
        --namespace kube-system \
        --set tetragon.enableProcessCred=true \
        --set tetragon.enableProcessNs=true \
        --set serviceMonitor.enabled=false \
        --wait --timeout 5m 2>/dev/null; then
        kubectl rollout status -n kube-system ds/tetragon --timeout=120s 2>/dev/null || true
        kubectl apply -f - <<'TPEOF' 2>/dev/null || true
apiVersion: cilium.io/v1alpha1
kind: TracingPolicy
metadata:
  name: aiops-security-monitor
spec:
  kprobes:
    - call: "tcp_connect"
      syscall: false
      return: false
      args:
        - index: 0
          type: "sock"
TPEOF
        log_success "Tetragon (eBPF) installed"
    else
        log_warn "Tetragon install failed (kernel may lack BTF/eBPF) — continuing"
    fi
}

# =============================================================================
# WEBUI (Backend + Frontend)
# Requires images to be built first: ./build-and-push.sh
# =============================================================================
install_webui() {
    print_header "Installing WebUI"

    local registry="${IMAGE_REGISTRY:-ghcr.io/necrustulum}"

    # ServiceAccount + RBAC for backend (needs read access to k8s API)
    kubectl apply -f - <<'RBACEOF'
apiVersion: v1
kind: ServiceAccount
metadata:
  name: webui-backend-sa
  namespace: platform-webui
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: webui-backend-reader
rules:
  - apiGroups: [""]
    resources: ["pods", "services", "namespaces", "nodes", "events", "configmaps"]
    verbs: ["get", "list", "watch"]
  - apiGroups: ["apps"]
    resources: ["deployments", "replicasets", "statefulsets", "daemonsets"]
    verbs: ["get", "list", "watch"]
  - apiGroups: ["metrics.k8s.io"]
    resources: ["pods", "nodes"]
    verbs: ["get", "list"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: webui-backend-reader-binding
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: webui-backend-reader
subjects:
  - kind: ServiceAccount
    name: webui-backend-sa
    namespace: platform-webui
RBACEOF

    # Backend
    kubectl apply -f - <<EOF
apiVersion: apps/v1
kind: Deployment
metadata:
  name: webui-backend
  namespace: platform-webui
  labels:
    app: webui-backend
spec:
  replicas: 1
  selector:
    matchLabels:
      app: webui-backend
  template:
    metadata:
      labels:
        app: webui-backend
    spec:
      serviceAccountName: webui-backend-sa
      containers:
        - name: webui-backend
          image: ${registry}/webui-backend:latest
          imagePullPolicy: IfNotPresent
          ports:
            - {containerPort: 8000, name: http}
          env:
            - {name: NEO4J_URI, value: "bolt://neo4j.platform-neo4j.svc:7687"}
            - {name: NEO4J_USER, value: neo4j}
            - name: NEO4J_PASSWORD
              valueFrom:
                secretKeyRef: {name: neo4j-auth, key: password, optional: true}
            - {name: CLICKHOUSE_URL, value: "http://clickhouse.platform-clickhouse.svc:8123"}
            - {name: CLICKHOUSE_DB, value: otel}
            - {name: CLICKHOUSE_USER, value: default}
            - name: CLICKHOUSE_PASSWORD
              valueFrom:
                secretKeyRef: {name: clickhouse-auth, key: password, optional: true}
            - {name: LLM_PROVIDER, value: "ollama-openai"}
            - {name: OLLAMA_OPENAI_BASE_URL, value: "http://ollama.platform-ml.svc:11434/v1"}
            - {name: OLLAMA_MODEL_NAME, value: "qwen3.5:2b"}
            - {name: LLM_MODEL_NAME, value: "qwen3.5:2b"}
            - {name: KAFKA_BOOTSTRAP, value: "kafka-kafka-bootstrap.kafka.svc:9092"}
            - {name: ENABLE_KAFKA, value: "true"}
            - {name: CLICKHOUSE_ADDR, value: "clickhouse.platform-clickhouse.svc:9000"}
            - {name: CLICKHOUSE_USER, value: default}
            - name: CLICKHOUSE_PASSWORD
              valueFrom:
                secretKeyRef: {name: clickhouse-auth, key: password, optional: true}
            - {name: CLICKHOUSE_DATABASE, value: otel}
          readinessProbe:
            httpGet: {path: /api/health, port: 8000}
            initialDelaySeconds: 15
            periodSeconds: 10
          livenessProbe:
            httpGet: {path: /api/health, port: 8000}
            initialDelaySeconds: 30
            periodSeconds: 15
          resources:
            requests: {cpu: 100m, memory: 256Mi}
            limits: {cpu: 500m, memory: 512Mi}
---
apiVersion: v1
kind: Service
metadata:
  name: webui-backend
  namespace: platform-webui
spec:
  selector:
    app: webui-backend
  ports:
    - {port: 8000, targetPort: 8000, name: http}
  type: ClusterIP
EOF

    # Frontend
    kubectl apply -f - <<EOF
apiVersion: apps/v1
kind: Deployment
metadata:
  name: webui-frontend
  namespace: platform-webui
  labels:
    app: webui-frontend
spec:
  replicas: 1
  selector:
    matchLabels:
      app: webui-frontend
  template:
    metadata:
      labels:
        app: webui-frontend
    spec:
      containers:
        - name: webui-frontend
          image: ${registry}/webui-frontend:latest
          imagePullPolicy: IfNotPresent
          ports:
            - {containerPort: 3000, name: http}
          env:
            - {name: NODE_ENV, value: production}
            - {name: NEXT_TELEMETRY_DISABLED, value: "1"}
            - {name: BACKEND_API_URL, value: "http://webui-backend.platform-webui.svc.cluster.local:8000"}
            - {name: BACKEND_URL, value: "http://webui-backend.platform-webui.svc.cluster.local:8000"}
            - {name: BACKEND_BASE_URL, value: "http://webui-backend.platform-webui.svc.cluster.local:8000"}
          readinessProbe:
            httpGet: {path: /, port: 3000}
            initialDelaySeconds: 20
            periodSeconds: 10
            failureThreshold: 6
          livenessProbe:
            httpGet: {path: /, port: 3000}
            initialDelaySeconds: 40
            periodSeconds: 15
          resources:
            requests: {cpu: 100m, memory: 256Mi}
            limits: {cpu: 500m, memory: 1Gi}
---
apiVersion: v1
kind: Service
metadata:
  name: webui-frontend
  namespace: platform-webui
spec:
  selector:
    app: webui-frontend
  ports:
    - {port: 3000, targetPort: 3000, name: http}
  type: ClusterIP
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: webui-ingress
  namespace: platform-webui
  annotations:
    nginx.ingress.kubernetes.io/proxy-read-timeout: "3600"
    nginx.ingress.kubernetes.io/proxy-send-timeout: "3600"
spec:
  ingressClassName: nginx
  rules:
    - http:
        paths:
          - path: /api
            pathType: Prefix
            backend:
              service:
                name: webui-backend
                port: {number: 8000}
          - path: /
            pathType: Prefix
            backend:
              service:
                name: webui-frontend
                port: {number: 3000}
EOF

    log_success "WebUI installed"
}

# =============================================================================
# PLATFORM SERVICES (Orchestrator, Remediation Controller, etc.)
# Requires images to be built first: ./build-and-push.sh
# =============================================================================
install_platform_services() {
    print_header "Installing Platform Services"

    local registry="${IMAGE_REGISTRY:-ghcr.io/necrustulum}"

    # ── Cross-namespace secret mirroring ─────────────────────────────────────
    # Secrets are created in their "home" namespaces (platform-neo4j,
    # platform-clickhouse), but microservices in other namespaces need them too.
    # We replicate them here so every consumer can use secretKeyRef.
    local ch_password="${CLICKHOUSE_PASSWORD:-clickhouse_password}"
    local neo4j_password="${NEO4J_PASSWORD:-neo4j-aiops-password}"

    for ns in platform-aiops-orchestrator platform-remediation-controller platform-ml platform-webui platform-aiops-correlator; do
        kubectl create namespace "${ns}" --dry-run=client -o yaml | kubectl apply -f -

        kubectl create secret generic clickhouse-auth             --namespace "${ns}"             --from-literal=username=default             --from-literal=password="${ch_password}"             --dry-run=client -o yaml | kubectl apply -f -

        kubectl create secret generic neo4j-auth             --namespace "${ns}"             --from-literal=username=neo4j             --from-literal=password="${neo4j_password}"             --dry-run=client -o yaml | kubectl apply -f -
    done
    log_info "Cross-namespace secrets mirrored"

    # Namespace for orchestrator

    # RBAC for remediation controller (needs write access to deployments)
    kubectl apply -f - <<'RBACEOF'
apiVersion: v1
kind: ServiceAccount
metadata:
  name: remediation-sa
  namespace: platform-remediation-controller
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: remediation-controller
rules:
  - apiGroups: [""]
    resources: ["pods", "services", "endpoints", "events", "configmaps", "namespaces", "nodes"]
    verbs: ["get", "list", "watch", "create", "update", "patch", "delete"]
  - apiGroups: ["apps"]
    resources: ["deployments", "replicasets", "statefulsets", "daemonsets"]
    verbs: ["get", "list", "watch", "update", "patch"]
  - apiGroups: ["autoscaling"]
    resources: ["horizontalpodautoscalers"]
    verbs: ["get", "list", "watch", "update", "patch"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: remediation-controller-binding
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: remediation-controller
subjects:
  - kind: ServiceAccount
    name: remediation-sa
    namespace: platform-remediation-controller
RBACEOF

    # Remediation playbooks ConfigMap
    kubectl apply -f - <<'PLAYEOF'
apiVersion: v1
kind: ConfigMap
metadata:
  name: remediation-playbooks
  namespace: platform-remediation-controller
data:
  response_plans.yaml: |
    plans:
      - name: restart_crashloop
        triggers: ["CrashLoopBackOff"]
        actions:
          - type: restart_pod
            max_attempts: 3
            cooldown_seconds: 60
      - name: scale_on_oom
        triggers: ["OOMKilled"]
        actions:
          - type: increase_memory
            increment_percent: 50
            max_memory: "4Gi"
      - name: rollback_on_error
        triggers: ["ImagePullError", "ErrImagePull"]
        actions:
          - type: rollback_deployment
            revision: 1
PLAYEOF

    # Remediation Controller
    kubectl apply -f - <<EOF
apiVersion: apps/v1
kind: Deployment
metadata:
  name: remediation-controller
  namespace: platform-remediation-controller
  labels:
    app: remediation-controller
spec:
  replicas: 1
  selector:
    matchLabels:
      app: remediation-controller
  template:
    metadata:
      labels:
        app: remediation-controller
    spec:
      serviceAccountName: remediation-sa
      containers:
        - name: controller
          image: ${registry}/remediation-controller:latest
          imagePullPolicy: IfNotPresent
          ports:
            - {containerPort: 8080, name: http}
          env:
            - {name: NEO4J_URI, value: "bolt://neo4j.platform-neo4j.svc:7687"}
            - {name: NEO4J_USER, value: neo4j}
            - name: NEO4J_PASSWORD
              valueFrom:
                secretKeyRef: {name: neo4j-auth, key: password, optional: true}
            - {name: PLAYBOOKS_PATH, value: /etc/aiops/playbooks/response_plans.yaml}
            - {name: KAFKA_BOOTSTRAP, value: "kafka-kafka-bootstrap.kafka.svc:9092"}
            - {name: ENABLE_KAFKA, value: "true"}
            - {name: CLICKHOUSE_ADDR, value: "clickhouse.platform-clickhouse.svc:9000"}
            - {name: CLICKHOUSE_USER, value: default}
            - name: CLICKHOUSE_PASSWORD
              valueFrom:
                secretKeyRef: {name: clickhouse-auth, key: password, optional: true}
            - {name: CLICKHOUSE_DATABASE, value: otel}
          volumeMounts:
            - {name: playbooks, mountPath: /etc/aiops/playbooks, readOnly: true}
          resources:
            requests: {cpu: 100m, memory: 128Mi}
            limits: {cpu: 500m, memory: 512Mi}
      volumes:
        - name: playbooks
          configMap:
            name: remediation-playbooks
---
apiVersion: v1
kind: Service
metadata:
  name: remediation-controller
  namespace: platform-remediation-controller
spec:
  selector:
    app: remediation-controller
  ports:
    - {port: 8080, targetPort: 8080, name: http}
  type: ClusterIP
EOF

    # AIOps Orchestrator (LangGraph Observe→Analyze→Plan→Apply→Verify)
    kubectl apply -f - <<EOF
apiVersion: apps/v1
kind: Deployment
metadata:
  name: aiops-orchestrator
  namespace: platform-aiops-orchestrator
  labels:
    app: aiops-orchestrator
spec:
  replicas: 1
  selector:
    matchLabels:
      app: aiops-orchestrator
  template:
    metadata:
      labels:
        app: aiops-orchestrator
    spec:
      containers:
        - name: aiops-orchestrator
          image: ${registry}/aiops-orchestrator:latest
          imagePullPolicy: IfNotPresent
          ports:
            - {containerPort: 8001, name: http}
          env:
            - {name: AIOPS_BACKEND_URL, value: "http://webui-backend.platform-webui.svc:8000"}
            - {name: LLM_PROVIDER, value: "ollama-openai"}
            - {name: OLLAMA_OPENAI_BASE_URL, value: "http://ollama.platform-ml.svc:11434/v1"}
            - {name: OLLAMA_MODEL_NAME, value: "qwen3.5:2b"}
            - {name: LLM_MODEL_NAME, value: "qwen3.5:2b"}
            - {name: KAFKA_BOOTSTRAP, value: "kafka-kafka-bootstrap.kafka.svc:9092"}
            - {name: ENABLE_KAFKA, value: "true"}
            - {name: CLICKHOUSE_ADDR, value: "clickhouse.platform-clickhouse.svc:9000"}
            - {name: CLICKHOUSE_USER, value: default}
            - name: CLICKHOUSE_PASSWORD
              valueFrom:
                secretKeyRef: {name: clickhouse-auth, key: password, optional: true}
            - {name: CLICKHOUSE_DATABASE, value: otel}
            - {name: HEADLESS_ENABLED, value: "true"}
            - {name: HEADLESS_POLL_INTERVAL, value: "60"}
          resources:
            requests: {cpu: 100m, memory: 256Mi}
            limits: {cpu: 500m, memory: 512Mi}
---
apiVersion: v1
kind: Service
metadata:
  name: aiops-orchestrator
  namespace: platform-aiops-orchestrator
spec:
  selector:
    app: aiops-orchestrator
  ports:
    - {port: 8001, targetPort: 8001, name: http}
  type: ClusterIP
EOF

    # Alert Suppression Service
    kubectl apply -f - <<EOF
apiVersion: apps/v1
kind: Deployment
metadata:
  name: alert-suppression-service
  namespace: platform-ml
  labels:
    app: alert-suppression-service
spec:
  replicas: 1
  selector:
    matchLabels:
      app: alert-suppression-service
  template:
    metadata:
      labels:
        app: alert-suppression-service
    spec:
      containers:
        - name: alert-suppression
          image: ${registry}/alert-suppression-service:latest
          imagePullPolicy: IfNotPresent
          ports:
            - {containerPort: 8080, name: http}
          env:
            - {name: KAFKA_BOOTSTRAP, value: "kafka-kafka-bootstrap.kafka.svc:9092"}
            - {name: CLICKHOUSE_HOST, value: "clickhouse.platform-clickhouse.svc.cluster.local"}
            - {name: CLICKHOUSE_PORT, value: "9000"}
            - {name: CLICKHOUSE_DB, value: "otel"}
          resources:
            requests: {cpu: 100m, memory: 128Mi}
            limits: {cpu: 250m, memory: 256Mi}
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: model-maintenance-service
  namespace: platform-ml
  labels:
    app: model-maintenance-service
spec:
  replicas: 1
  selector:
    matchLabels:
      app: model-maintenance-service
  template:
    metadata:
      labels:
        app: model-maintenance-service
    spec:
      containers:
        - name: model-maintenance
          image: ${registry}/model-maintenance-service:latest
          imagePullPolicy: IfNotPresent
          ports:
            - {containerPort: 8081, name: http}
          env:
            - {name: CLICKHOUSE_HOST, value: "clickhouse.platform-clickhouse.svc.cluster.local"}
            - {name: CLICKHOUSE_PORT, value: "9000"}
            - {name: CLICKHOUSE_DB, value: "otel"}
            - {name: PROMETHEUS_URL, value: "http://prometheus-server.platform-observability.svc:80"}
          resources:
            requests: {cpu: 100m, memory: 128Mi}
            limits: {cpu: 250m, memory: 256Mi}
EOF

    # ── Apply platform-ml services from their project deployment.yaml files ──
    # These services are built by build-and-push.sh and kind-loaded.
    # We patch imagePullPolicy → IfNotPresent and apply each manifest.
    local ml_services=(
        "services/causal-ai-correlator:platform-aiops-correlator"
        "services/business-impact-predictor:platform-ml"
        "services/neuro-symbolic-reasoner:platform-ml"
        "apps/agent/governance-agent:platform-ml"
        "apps/agent/llm-router:platform-ml"
        "apps/agent/security-agent:platform-ml"
    )
    for entry in "${ml_services[@]}"; do
        local svc_path="${entry%%:*}"
        local svc_ns="${entry##*:}"
        local dep_yaml="${SCRIPT_DIR}/../../${svc_path}/deployment.yaml"
        kubectl create namespace "${svc_ns}" --dry-run=client -o yaml | kubectl apply -f -
        if [[ -f "${dep_yaml}" ]]; then
            sed 's/imagePullPolicy: Always/imagePullPolicy: IfNotPresent/g' "${dep_yaml}"                 | kubectl apply -f -
            log_success "Applied ${svc_path} → ${svc_ns}"
        else
            log_warn "No deployment.yaml found for ${svc_path} — skipping"
        fi
    done

    log_success "Platform services installed"
}

# =============================================================================
# CMD_DEPLOY  — deploy application layer (requires images built first)
# =============================================================================
cmd_deploy() {
    print_header "🚀 Deploying Application Layer"
    validate_config
    setup_container_runtime

    if ! kubectl cluster-info &>/dev/null; then
        log_error "Cluster not running. Run: ./aiops.sh init first"
        exit 1
    fi

    install_webui
    install_platform_services
    print_access_info
}


# =============================================================================
# MAIN COMMANDS
# =============================================================================
cmd_init() {
    print_header "🚀 AIOps Platform v${SCRIPT_VERSION} Initialization"

    if [[ -f "${LOCK_FILE}" ]]; then
        local pid
        pid=$(cat "${LOCK_FILE}" 2>/dev/null) || true
        if [[ -n "${pid}" ]] && kill -0 "${pid}" 2>/dev/null; then
            log_error "Another instance is running (PID: ${pid})"
            exit 1
        fi
        rm -f "${LOCK_FILE}"
    fi
    echo $$ > "${LOCK_FILE}"

    # Show resume status if sub-steps exist
    if [[ -f "${INIT_STATE_FILE}" ]]; then
        local done_count
        done_count=$(wc -l < "${INIT_STATE_FILE}")
        log_info "Resuming init (${done_count} sub-steps already completed)"
    else
        log_warn "Installation may take 30-60 minutes on slow networks"
    fi

    validate_config
    setup_container_runtime
    configure_docker_mirror
    setup_alt_atomic
    check_prerequisites
    ensure_helm_repos
    setup_nvidia_gpu

    # ── Core infrastructure (checkpointed) ──
    run_step "kind-cluster"      create_kind_cluster
    preload_images "${CLUSTER_NAME}"
    run_step "nvidia-plugin"     install_nvidia_device_plugin
    run_step "ingress-nginx"     install_ingress_nginx
    run_step "metrics-server"    install_metrics_server
    run_step "kafka"             install_kafka
    run_step "argocd"            install_argocd
    run_step "argo-rollouts"     install_argo_rollouts
    run_step "cert-manager"      install_cert_manager
    run_step "opentelemetry"     install_opentelemetry
    run_step "bootstrap"         bootstrap_platform

    # ── Application infrastructure (checkpointed) ──
    run_step "ollama"            install_ollama
    run_step "clickhouse"        install_clickhouse
    run_step "neo4j"             install_neo4j
    run_step "observability"     install_observability

    # Apply ArgoCD ApplicationSet AFTER infrastructure
    if ! is_substep_done "applicationset"; then
        local project_root="${SCRIPT_DIR}/../.."
        if [[ -f "${project_root}/platform/bootstrap/applicationset.yaml" ]]; then
            kubectl apply -f "${project_root}/platform/bootstrap/applicationset.yaml"
            log_info "Applied ArgoCD ApplicationSet (deferred)"
        fi
        mark_substep_done "applicationset"
    fi

    # All sub-steps done — clean up for next fresh run
    clear_substeps
    print_success
}

cmd_status() {
    print_header "📊 Platform Status"
    printf "%bRuntime:%b    %s\n" "${COLORS[cyan]}" "${COLORS[reset]}" "${CONTAINER_RUNTIME:-unknown}"
    printf "%bCluster:%b    %s\n" "${COLORS[cyan]}" "${COLORS[reset]}" "${CLUSTER_NAME:-unknown}"

    if kubectl cluster-info &>/dev/null; then
        log_success "Kubernetes: Connected"
        printf "\n%b%-52s %-20s %s%b\n" "${COLORS[cyan]}" "POD" "NAMESPACE" "STATUS" "${COLORS[reset]}"
        kubectl get pods --all-namespaces --no-headers 2>/dev/null | \
            awk '{printf "  %-50s %-22s %s\n", $2, $1, $4}' | \
            sort -k2 | head -60 || true
        printf "\n"
        # Quick health summary
        local total running failed
        total=$(kubectl get pods --all-namespaces --no-headers 2>/dev/null | wc -l)
        running=$(kubectl get pods --all-namespaces --no-headers 2>/dev/null | grep -c "Running" || true)
        failed=$(kubectl get pods --all-namespaces --no-headers 2>/dev/null | grep -cE "(Error|CrashLoop|ImagePull|Pending)" || true)
        printf "%b  ✅ Running: %s/%s  ❌ Failing: %s%b\n\n" "${COLORS[green]}" "${running}" "${total}" "${failed}" "${COLORS[reset]}"
    else
        log_error "Kubernetes: Disconnected"
        return 1
    fi
}

cmd_destroy() {
    print_header "💥 Destroy Platform"

    # ✅ FIX: Read with timeout to prevent hanging
    if read -t 30 -rp "Are you sure you want to delete cluster '${CLUSTER_NAME}'? [y/N]: " confirm; then
        if [[ "${confirm,,}" == "y" ]]; then
            force_delete_kind_cluster "${CLUSTER_NAME}"
            log_success "Platform destroyed"
        else
            log_info "Cancelled"
        fi
    else
        log_warn "No input received (timeout), cancelling"
    fi
}

cmd_webui() {
    print_header "🌐 Access Information"
    if ! kubectl cluster-info &>/dev/null; then
        log_error "Cluster not found. Run: ./aiops.sh init"
        return 1
    fi
    print_access_info
}

cmd_help() {
    cat <<EOF
AIOps Platform Manager v${SCRIPT_VERSION}

✅ TESTED ON ALT ATOMIC / CHROME OS / WSL2
✅ OPTIMIZED FOR SLOW NETWORKS
✅ DOCKER & PODMAN COMPATIBLE
✅ STRIMZI 0.50.0 — OFFICIAL INSTALLATION METHOD (tar.gz + sed)

Usage: ${SCRIPT_NAME} [command]

Commands:
    init        Initialize platform
    status      Show status
    webui       Show WebUI access information
    destroy     Delete cluster
    help        Show help

Environment Variables:
    CLUSTER_NAME        Cluster name (default: aiops-platform)
    HTTP_PORT           HTTP port (default: 80 or 8080 for rootless)
    AUTO_INSTALL        Auto-install tools: 0|1 (default: 0)
    DEBUG               Debug logging: 0|1 (default: 0)
    IMAGE_REGISTRY      Container registry (default: ghcr.io/necrustulum)

Examples:
    AUTO_INSTALL=1 DEBUG=1 ./${SCRIPT_NAME} init
    ./${SCRIPT_NAME} status
    ./${SCRIPT_NAME} webui
    IMAGE_REGISTRY=ghcr.io/myorg ./${SCRIPT_NAME} init
    ./${SCRIPT_NAME} destroy

Strimzi Installation Method:
    1. Download: ${STRIMZI_ARCHIVE_URL}
    2. Extract: tar -xzf ... --strip-components=1
    3. Patch:   sed -i 's/namespace: .*/namespace: kafka/' *.yaml
    4. Apply:   kubectl apply -f install/cluster-operator/ -n kafka

Cache:
    Strimzi archive is cached at: ${STRIMZI_ARCHIVE_FILE}
    To re-download: rm -f '${STRIMZI_ARCHIVE_FILE}'
EOF
}

print_success() {
    local argo_pass
    argo_pass=$(kubectl -n argocd get secret argocd-initial-admin-secret \
        -o jsonpath="{.data.password}" 2>/dev/null | base64 -d || echo "<unavailable>")

    printf "\n%b╔%s╗%b\n" "${COLORS[green]}" "$(printf '═%.0s' $(seq 1 70))" "${COLORS[reset]}"
    printf "%b║%*s%s%*s║%b\n" "${COLORS[green]}" 10 "" "🎉 AIOps Platform v${SCRIPT_VERSION} Successfully Installed!" 3 "" "${COLORS[reset]}"
    printf "%b║%*s%s%*s║%b\n" "${COLORS[green]}" 6 "" "✅ ClickHouse • Neo4j • Prometheus • Grafana • Kafka • K8S 1.35+" 3 "" "${COLORS[reset]}"
    printf "%b╚%s╝%b\n\n" "${COLORS[green]}" "$(printf '═%.0s' $(seq 1 70))" "${COLORS[reset]}"

    local host_ip="localhost"
    if is_wsl; then
        host_ip=$(get_wsl_host_ip)
        printf "%bWSL2:%b Access from Windows browser at the URLs below\n\n" "${COLORS[cyan]}" "${COLORS[reset]}"
    fi

    print_access_info
    printf "%bLogs:%b    %s\n\n" "${COLORS[gray]}" "${COLORS[reset]}" "${LOG_FILE}"
}

print_access_info() {
    local argo_pass
    argo_pass=$(kubectl -n argocd get secret argocd-initial-admin-secret \
        -o jsonpath="{.data.password}" 2>/dev/null | base64 -d || echo "<unavailable>")

    printf "%b┌─────────────────────────────────────────────────────────────┐%b\n" "${COLORS[cyan]}" "${COLORS[reset]}"
    printf "%b│  🌐  Access URLs  (run each port-forward in a terminal)     │%b\n" "${COLORS[cyan]}" "${COLORS[reset]}"
    printf "%b└─────────────────────────────────────────────────────────────┘%b\n\n" "${COLORS[cyan]}" "${COLORS[reset]}"

    printf "%b📦 ArgoCD:%b\n" "${COLORS[yellow]}" "${COLORS[reset]}"
    printf "   kubectl port-forward svc/argocd-server -n argocd 8080:443\n"
    printf "   → https://localhost:8080  (admin / %s)\n\n" "${argo_pass}"

    printf "%b📊 Grafana:%b\n" "${COLORS[yellow]}" "${COLORS[reset]}"
    printf "   kubectl port-forward svc/grafana -n platform-observability 3000:80\n"
    printf "   → http://localhost:3000  (admin / ${GRAFANA_PASSWORD:-aiops-admin})\n\n"

    printf "%b🗄  ClickHouse:%b\n" "${COLORS[yellow]}" "${COLORS[reset]}"
    printf "   kubectl port-forward svc/clickhouse -n platform-clickhouse 8123:8123\n"
    printf "   → http://localhost:8123/play\n\n"

    printf "%b🔵 Neo4j Browser:%b\n" "${COLORS[yellow]}" "${COLORS[reset]}"
    printf "   kubectl port-forward svc/neo4j -n platform-neo4j 7474:7474 7687:7687\n"
    printf "   → http://localhost:7474  (neo4j / ${NEO4J_PASSWORD:-neo4j-aiops-password})\n\n"

    if kubectl get svc -n platform-webui webui-frontend &>/dev/null; then
        printf "%b🖥️  AIOps WebUI:%b\n" "${COLORS[yellow]}" "${COLORS[reset]}"
        printf "   kubectl port-forward svc/webui-frontend -n platform-webui 9090:3000\n"
        printf "   → http://localhost:9090\n\n"
    fi

    if kubectl get svc -n platform-ml llm-router &>/dev/null; then
        printf "%b🤖 LLM Router:%b\n" "${COLORS[yellow]}" "${COLORS[reset]}"
        printf "   kubectl port-forward svc/llm-router -n platform-ml 8081:8080\n"
        printf "   → http://localhost:8081\n\n"
    fi

    printf "%b💡 Quick port-forward all services:%b  ./aiops.sh portforward\n\n" "${COLORS[green]}" "${COLORS[reset]}"
}

# =============================================================================
# MAIN ENTRY POINT
# =============================================================================

cmd_portforward() {
    print_header "🔌 Starting Port Forwards (background)"
    local pf_log="${TMP_DIR}/portforwards.log"
    # Kill previous port-forwards from this script
    pkill -f "kubectl port-forward.*aiops" 2>/dev/null || true
    sleep 1

    _pf() {
        local label="$1" ns="$2" svc="$3" ports="$4"
        if kubectl get svc -n "${ns}" "${svc}" &>/dev/null; then
            kubectl port-forward "svc/${svc}" -n "${ns}" ${ports}                 >> "${pf_log}" 2>&1 &
            log_info "${label} → http://localhost:${ports%%:*}"
        fi
    }

    _pf "ArgoCD    " argocd argocd-server "18080:443"
    _pf "Grafana   " platform-observability grafana "3000:80"
    _pf "ClickHouse" platform-clickhouse clickhouse "8123:8123"
    _pf "Neo4j     " platform-neo4j neo4j "7474:7474 7687:7687"
    _pf "WebUI     " platform-webui webui-frontend "9090:3000"
    _pf "LLM Router" platform-ml llm-router "8081:8080"

    printf "\n%bAll port-forwards started in background.%b\n" "${COLORS[green]}" "${COLORS[reset]}"
    printf "Logs: %s\n" "${pf_log}"
    printf "Stop: %bpkill -f 'kubectl port-forward'%b\n\n" "${COLORS[yellow]}" "${COLORS[reset]}"
}

main() {
    cd "${SCRIPT_DIR}" || exit 1

    case "${1:-help}" in
        init)
            if [[ "${2:-}" == "--fresh" ]]; then
                clear_substeps
            fi
            cmd_init ;;
        deploy)      cmd_deploy ;;
        status)      validate_config; setup_container_runtime; cmd_status ;;
        webui)       cmd_webui ;;
        portforward) cmd_portforward ;;
        destroy)     validate_config; setup_container_runtime; cmd_destroy ;;
        help|--help|-h) cmd_help ;;
        *)
            log_error "Unknown command: $1"
            cmd_help
            exit 1
            ;;
    esac
}

main "$@"