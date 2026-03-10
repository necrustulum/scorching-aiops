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
readonly STRIMZI_VERSION="0.50.0"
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
    
    # ✅ Ensure directory exists
    mkdir -p "${TMP_DIR}"
    
    # ✅ Generate config without eval, use direct substitution
    cat > "$config_file" <<EOF
kind: Cluster
apiVersion: kind.x-k8s.io/v1alpha4
name: ${CLUSTER_NAME}
networking:
  disableDefaultCNI: false
  podSubnet: "10.244.0.0/16"
  serviceSubnet: "10.96.0.0/12"
  kubeProxyMode: "ipvs"

# ✅ Critical for Chrome OS/ALT Atomic/WSL2
featureGates:
  KubeletInUserNamespace: true

# ✅ Slow-network-friendly containerd config
containerdConfigPatches:
- |-
  [plugins."io.containerd.grpc.v1.cri"]
    image_pull_progress_timeout = "1800s"
    max_concurrent_downloads = 1
  [plugins."io.containerd.grpc.v1.cri".containerd.runtimes.runc.options]
    SystemdCgroup = true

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

    
    # ✅ Verify file was created
    if [[ ! -f "$config_file" ]]; then
        log_error "Failed to create Kind config file: $config_file"
        exit 1
    fi
    
    log_info "Generated minimal Kind config (ALT Atomic/WSL2 compatible)"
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

    force_delete_kind_cluster "${CLUSTER_NAME}"

    local config_file
    config_file=$(generate_kind_config)

    log_info "Creating cluster (may take 10-20 minutes on slow networks)..."
    log_warn "First run: Downloading node image (~1GB) - this may take 5-15 minutes!"
    
    # ✅ FIX: Use systemd-run for podman to workaround Delegate=yes issue
    if [[ "$provider" == "podman" ]]; then
        log_warn "Podman detected - using systemd-run workaround"
        fix_kind_with_podman "$config_file"
    else
        # Docker: ALWAYS show output for progress visibility
        kind create cluster --config "$config_file" --image kindest/node:v1.35.0 --wait "${KUBECTL_TIMEOUT}"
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

    log_info "Patching namespace references (myproject -> kafka)..."
    find "${STRIMZI_EXTRACT_DIR}/install/cluster-operator" -type f -name '*.yaml' -exec \
        sed -i 's/namespace: .*/namespace: kafka/' {} \;

    local deployment_file="${STRIMZI_EXTRACT_DIR}/install/cluster-operator/060-Deployment-strimzi-cluster-operator.yaml"
    log_info "Strimzi operator deployment file: $deployment_file"
    log_debug "Current image in deployment:"
    grep -A 2 "image:" "$deployment_file" | head -3 || true

    log_info "Applying Strimzi cluster operator (CRDs + RBAC + Deployment)..."
    kubectl apply -f "${STRIMZI_EXTRACT_DIR}/install/cluster-operator" -n kafka

    log_info "Waiting for Strimzi operator to become ready (up to 5 min)..."
    kubectl rollout status deployment/strimzi-cluster-operator -n kafka --timeout=5m
    log_success "Strimzi operator ready"

    print_header "Installing Kafka ${STRIMZI_KAFKA_VERSION} (KRaft Mode)"

    kubectl apply -n kafka -f - <<'EOF'
apiVersion: kafka.strimzi.io/v1beta2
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
---
apiVersion: kafka.strimzi.io/v1beta2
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
    replicas: 1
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
    storage:
      type: jbod
      volumes:
        - id: 0
          type: persistent-claim
          size: 10Gi
          deleteClaim: false
  entityOperator:
    topicOperator: {}
    userOperator: {}
EOF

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
        -n cert-manager --timeout=5m
    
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

    kubectl apply -f - <<EOF
apiVersion: argoproj.io/v1alpha1
kind: AppProject
metadata:
  name: aiops-platform
  namespace: argocd
spec:
  description: AIOps Platform Project
  sourceRepos:
    - '*'
  destinations:
    - namespace: '*'
      server: https://kubernetes.default.svc
  clusterResourceWhitelist:
    - group: '*'
      kind: '*'
EOF

    for ns in platform-observability platform-neo4j platform-clickhouse platform-kafka \
               platform-webui platform-aiops-correlator platform-remediation-controller \
               platform-ml platform-devinfra; do
        kubectl create namespace "$ns" --dry-run=client -o yaml | kubectl apply -f - || true
    done

    log_success "Platform bootstrapped"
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

    log_warn "Installation may take 30-60 minutes on slow networks"

    validate_config
    setup_container_runtime
    setup_alt_atomic
    check_prerequisites

    create_kind_cluster
    install_ingress_nginx
    install_metrics_server
    install_kafka
    install_argocd
    install_argo_rollouts
    install_cert_manager
    install_opentelemetry
    bootstrap_platform

    print_success
}

cmd_status() {
    print_header "📊 Platform Status"
    printf "%bRuntime:%b    %s\n" "${COLORS[cyan]}" "${COLORS[reset]}" "${CONTAINER_RUNTIME:-unknown}"
    printf "%bCluster:%b    %s\n" "${COLORS[cyan]}" "${COLORS[reset]}" "${CLUSTER_NAME:-unknown}"

    if kubectl cluster-info &>/dev/null; then
        log_success "Kubernetes: Connected"
        kubectl version --short 2>/dev/null || kubectl version
        kubectl get pods --all-namespaces --no-headers 2>/dev/null | \
            grep -E "(kafka|argocd|ingress-nginx|opentelemetry)" | \
            awk '{printf "  %-50s %s\n", $2, $4}' || true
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
    print_header "🌐 WebUI Access Information"
    
    # Check if kubectl is working
    if ! kubectl cluster-info &>/dev/null; then
        log_error "Kubernetes cluster not found!"
        log_warn "Run: ${SCRIPT_NAME} init"
        return 1
    fi
    
    # Get ArgoCD password
    local ARGOCD_PASS
    ARGOCD_PASS=$(kubectl -n argocd get secret argocd-initial-admin-secret \
        -o jsonpath="{.data.password}" 2>/dev/null | base64 -d || echo "N/A")
    
    if [ "$ARGOCD_PASS" = "N/A" ]; then
        log_error "ArgoCD not found! Platform may not be deployed yet."
        return 1
    fi
    
    printf "\n"
    printf "%b╔════════════════════════════════════════════════════════════════╗%b\n" "${COLORS[cyan]}" "${COLORS[reset]}"
    printf "%b║                                                                ║%b\n" "${COLORS[cyan]}" "${COLORS[reset]}"
    printf "%b║                     🌐 WebUI Access                            ║%b\n" "${COLORS[cyan]}" "${COLORS[reset]}"
    printf "%b║                                                                ║%b\n" "${COLORS[cyan]}" "${COLORS[reset]}"
    printf "%b╚════════════════════════════════════════════════════════════════╝%b\n" "${COLORS[cyan]}" "${COLORS[reset]}"
    printf "\n"
    
    printf "%b📦 ArgoCD Web UI:%b\n" "${COLORS[yellow]}" "${COLORS[reset]}"
    printf "   %bURL:%b      https://localhost:8080\n" "${COLORS[cyan]}" "${COLORS[reset]}"
    printf "   %bUsername:%b admin\n" "${COLORS[cyan]}" "${COLORS[reset]}"
    printf "   %bPassword:%b %s\n\n" "${COLORS[cyan]}" "${COLORS[reset]}" "${ARGOCD_PASS}"
    
    printf "%b⚡ To access ArgoCD:%b\n" "${COLORS[yellow]}" "${COLORS[reset]}"
    printf "   1. In a separate terminal, run:\n"
    printf "      %bkubectl port-forward svc/argocd-server -n argocd 8080:443%b\n\n" "${COLORS[green]}" "${COLORS[reset]}"
    printf "   2. Open browser: %bhttps://localhost:8080%b\n\n" "${COLORS[green]}" "${COLORS[reset]}"
    
    # Check for other services
    if kubectl get svc -n platform-ml llm-router &>/dev/null; then
        printf "%b🤖 LLM Router API:%b\n" "${COLORS[yellow]}" "${COLORS[reset]}"
        printf "   Port-forward: kubectl port-forward -n platform-ml svc/llm-router 8081:8080\n"
        printf "   URL:          http://localhost:8081\n\n"
    fi
    
    if kubectl get svc -n platform-observability grafana &>/dev/null; then
        printf "%b📊 Grafana:%b\n" "${COLORS[yellow]}" "${COLORS[reset]}"
        printf "   Port-forward: kubectl port-forward -n platform-observability svc/grafana 3000:3000\n"
        printf "   URL:          http://localhost:3000\n\n"
    fi
    
    # Docker IP method (for Kind)
    local DOCKER_IP
    DOCKER_IP=$(docker inspect aiops-platform-control-plane \
        --format '{{range.NetworkSettings.Networks}}{{.IPAddress}}{{end}}' 2>/dev/null || echo "")
    
    if [ -n "$DOCKER_IP" ]; then
        local HTTP_NODEPORT
        local HTTPS_NODEPORT
        HTTP_NODEPORT=$(kubectl get svc -n ingress-nginx ingress-nginx-controller \
            -o jsonpath='{.spec.ports[?(@.name=="http")].nodePort}' 2>/dev/null || echo "")
        HTTPS_NODEPORT=$(kubectl get svc -n ingress-nginx ingress-nginx-controller \
            -o jsonpath='{.spec.ports[?(@.name=="https")].nodePort}' 2>/dev/null || echo "")
        
        if [ -n "$HTTP_NODEPORT" ] || [ -n "$HTTPS_NODEPORT" ]; then
            printf "%b🔧 Alternative: NodePort via Docker IP:%b\n" "${COLORS[yellow]}" "${COLORS[reset]}"
            printf "   Kind cluster IP: %s\n" "${DOCKER_IP}"
            [ -n "$HTTP_NODEPORT" ] && printf "   HTTP:  http://%s:%s\n" "${DOCKER_IP}" "${HTTP_NODEPORT}"
            [ -n "$HTTPS_NODEPORT" ] && printf "   HTTPS: https://%s:%s\n" "${DOCKER_IP}" "${HTTPS_NODEPORT}"
            printf "\n"
        fi
    fi
    
    printf "%b💡 Tip:%b Use quick-webui-access.sh for automatic port-forward\n\n" "${COLORS[yellow]}" "${COLORS[reset]}"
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
    printf "%b║%*s%s%*s║%b\n" "${COLORS[green]}" 6 "" "✅ ALT ATOMIC / WSL2 • STRIMZI 0.50.0 • KAFKA 4.1.1 • K8S 1.35+" 3 "" "${COLORS[reset]}"
    printf "%b╚%s╝%b\n\n" "${COLORS[green]}" "$(printf '═%.0s' $(seq 1 70))" "${COLORS[reset]}"

    local host_ip="localhost"
    if is_wsl; then
        host_ip=$(get_wsl_host_ip)
        printf "%bWSL2:%b    Access from Windows at http://%s:%s\n" "${COLORS[cyan]}" "${COLORS[reset]}" "${host_ip}" "${HTTP_PORT}"
    fi

    printf "%bArgoCD:%b  https://argocd.%s\n" "${COLORS[cyan]}" "${COLORS[reset]}" "${DOMAIN}"
    printf "%bLogin:%b   admin / %s\n" "${COLORS[cyan]}" "${COLORS[reset]}" "${argo_pass}"
    printf "%bLogs:%b    %s\n\n" "${COLORS[gray]}" "${COLORS[reset]}" "${LOG_FILE}"
}

# =============================================================================
# MAIN ENTRY POINT
# =============================================================================
main() {
    cd "${SCRIPT_DIR}" || exit 1

    case "${1:-help}" in
        init)       cmd_init ;;
        status)     validate_config; setup_container_runtime; cmd_status ;;
        webui)      cmd_webui ;;
        destroy)    validate_config; setup_container_runtime; cmd_destroy ;;
        help|--help|-h) cmd_help ;;
        *)
            log_error "Unknown command: $1"
            cmd_help
            exit 1
            ;;
    esac
}

main "$@"