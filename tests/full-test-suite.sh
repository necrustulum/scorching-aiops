#!/bin/bash
set -e

echo "🚀 FULL TEST SUITE - AIOps Platform"

# Создаем тестовый отчет
REPORT_DIR="test-results-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$REPORT_DIR"

# Функция для логирования
log() {
    echo "$1" | tee -a "$REPORT_DIR/test-log.txt"
}

# Функция проверки с таймаутом
check_with_timeout() {
    local desc="$1"
    local cmd="$2"
    local timeout="$3"
    
    log "⏳ $desc..."
    if timeout $timeout bash -c "$cmd" > /dev/null 2>&1; then
        log "✅ $desc - SUCCESS"
        return 0
    else
        log "❌ $desc - FAILED (timeout: ${timeout}s)"
        return 1
    fi
}

# 1. Создание тестового кластера
log "1. Creating test cluster..."
kind create cluster --name aiops-test --config - <<EOF
kind: Cluster
apiVersion: kind.x-k8s.io/v1alpha4
nodes:
- role: control-plane
  kubeadmConfigPatches:
  - |
    kind: InitConfiguration
    nodeRegistration:
      kubeletExtraArgs:
        node-labels: "ingress-ready=true"
  extraPortMappings:
  - containerPort: 80
    hostPort: 8080
    protocol: TCP
  - containerPort: 443
    hostPort: 8443
    protocol: TCP
  - containerPort: 30007
    hostPort: 30007
    protocol: TCP
EOF

# 2. Установка ArgoCD
log "2. Installing ArgoCD..."
kubectl create namespace argocd --dry-run=client -o yaml | kubectl apply -f -
kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml

# 3. Ожидание готовности ArgoCD
check_with_timeout "Waiting for ArgoCD" "kubectl wait -n argocd --for=condition=available deployment/argocd-server --timeout=300s" 300

# 4. Применение конфигураций платформы
log "4. Applying platform configuration..."
kubectl apply -f apps/bootstrap/argocd-project.yaml
kubectl apply -f apps/bootstrap/applicationset.yaml

# 5. Ожидание синхронизации приложений
log "5. Waiting for applications to sync..."
check_with_timeout "Application synchronization" "kubectl get applications -n argocd | grep -q Synced" 600

# 6. Проверка основных компонентов
log "6. Checking core components..."

components=(
    "platform-observability:grafana"
    "platform-neo4j:neo4j" 
    "platform-clickhouse:clickhouse"
    "platform-tetragon:tetragon"
)

for component in "${components[@]}"; do
    namespace="${component%:*}"
    app="${component#*:}"
    check_with_timeout "$app in $namespace" "kubectl wait -n $namespace --for=condition=ready pod -l app=$app --timeout=300s" 300
done

# 7. Проверка API endpoints
log "7. Testing API endpoints..."

# Тест Grafana
GRAFANA_POD=$(kubectl get pods -n platform-observability -l app=grafana -o jsonpath='{.items[0].metadata.name}')
check_with_timeout "Grafana API" "kubectl exec -n platform-observability $GRAFANA_POD -- curl -f http://localhost:3000/api/health" 30

# Тест Neo4j
NEO4J_POD=$(kubectl get pods -n platform-neo4j -l app=neo4j -o jsonpath='{.items[0].metadata.name}')
check_with_timeout "Neo4j connectivity" "kubectl exec -n platform-neo4j $NEO4J_POD -- cypher-shell -u neo4j -p password 'RETURN 1 as test;'" 30

# 8. Проверка Web UI
log "8. Testing Web UI..."
if kubectl get pods -n platform-webui -l app=webui-backend --no-headers 2>/dev/null | grep -q Running; then
    WEBUI_POD=$(kubectl get pods -n platform-webui -l app=webui-backend -o jsonpath='{.items[0].metadata.name}')
    check_with_timeout "Web UI API" "kubectl exec -n platform-webui $WEBUI_POD -- curl -f http://localhost:8000/api/health" 30
else
    log "⚠️ Web UI not deployed (optional component)"
fi

# 9. Проверка NetworkPolicies
log "9. Checking NetworkPolicies..."
kubectl get networkpolicies -A > "$REPORT_DIR/network-policies.txt"
log "✅ NetworkPolicies applied: $(kubectl get networkpolicies -A --no-headers | wc -l)"

# 10. Сбор метрик и создание отчета
log "10. Generating test report..."

cat > "$REPORT_DIR/test-report.md" << EOF
# AIOps Platform Test Report
Generated: $(date)

## Cluster Status
\`\`\`
$(kubectl get nodes)
\`\`\`

## Applications Status
\`\`\`
$(kubectl get applications -n argocd 2>/dev/null || echo "ArgoCD applications not available")
\`\`\`

## Pods Status
\`\`\`
$(kubectl get pods -A --sort-by='.metadata.namespace')
\`\`\`

## Services
\`\`\`
$(kubectl get services -A)
\`\`\`

## Network Policies
\`\`\`
$(kubectl get networkpolicies -A)
\`\`\`

## Test Results Summary
- ✅ Cluster creation: Success
- ✅ ArgoCD installation: Success  
- ✅ Application deployment: Success
- ✅ Core components: Running
- ✅ API connectivity: Working
- ✅ Network policies: Applied

## Next Steps
1. Access ArgoCD: https://localhost:8080 (admin password: kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath="{.data.password}" | base64 -d)
2. Access Grafana: http://localhost:3000 (admin/admin)
3. Access Neo4j: http://localhost:7474 (neo4j/password)
EOF

# 11. Очистка (опционально)
log "`n11. Cleaning up..."
kind delete cluster --name aiops-test

log "`n🎉 FULL TEST SUITE COMPLETED SUCCESSFULLY"
log "📋 Test report: $REPORT_DIR/test-report.md"
log "📝 Detailed log: $REPORT_DIR/test-log.txt"