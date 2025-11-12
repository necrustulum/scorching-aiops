#!/bin/bash

# Цвета для вывода
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Функции логирования
log_info() {
    echo -e "${GREEN}INFO:${NC} $1"
}

log_warn() {
    echo -e "${YELLOW}WARN:${NC} $1"
}

log_error() {
    echo -e "${RED}ERROR:${NC} $1"
}

# Проверка зависимостей
check_dependencies() {
    local deps=("kubectl" "kind" "docker")
    for dep in "${deps[@]}"; do
        if ! command -v "$dep" &> /dev/null; then
            log_error "$dep not found. Please install it first."
            return 1
        fi
    done
    log_info "All dependencies satisfied"
    return 0
}

# Создание тестового инцидента
create_test_incident() {
    kubectl apply -f - << EOF
apiVersion: v1
kind: ConfigMap
metadata:
  name: test-incident
  namespace: platform-correlator
data:
  test-event.json: |
    {
      "event_type": "process_exec",
      "process": {
        "executable": "/usr/bin/curl",
        "pid": 12345
      },
      "k8s": {
        "pod": {
          "name": "test-pod",
          "namespace": "default"
        }
      },
      "timestamp": "$(date -Iseconds)"
    }
EOF
}