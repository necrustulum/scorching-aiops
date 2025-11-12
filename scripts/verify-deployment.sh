#!/bin/bash
set -e

echo "=== Проверка развертывания AIOps платформы ==="

# Проверка всех namespaces
namespaces=("argocd" "observability" "tetragon" "neo4j" "correlator" "webui" "default")

for ns in "${namespaces[@]}"; do
    echo "Проверка namespace: $ns"
    kubectl get namespace $ns || echo "❌ Namespace $ns не найден"
done

# Проверка подов
echo -e "\n=== Проверка подов ==="
kubectl get pods -n argocd
kubectl get pods -n observability
kubectl get pods -n tetragon
kubectl get pods -n neo4j
kubectl get pods -n correlator
kubectl get pods -n webui

# Проверка сервисов
echo -e "\n=== Проверка сервисов ==="
kubectl get svc -n argocd
kubectl get svc -n observability
kubectl get svc -n neo4j
kubectl get svc -n correlator
kubectl get svc -n webui

# Проверка Argo CD приложений
echo -e "\n=== Проверка Argo CD приложений ==="
kubectl get applications -n argocd || echo "❌ Argo CD приложения не найдены"

# Тест доступности API
echo -e "\n=== Тест API ==="
kubectl port-forward svc/webui-backend -n webui 8000:8000 &
PF_PID=$!
sleep 5

curl -f http://localhost:8000/api/health && echo "✅ API доступен" || echo "❌ API недоступен"
kill $PF_PID

# Проверка Grafana
echo -e "\n=== Проверка Grafana ==="
kubectl port-forward svc/grafana -n observability 3000:3000 &
GF_PID=$!
sleep 5

curl -f http://localhost:3000/api/health && echo "✅ Grafana доступна" || echo "❌ Grafana недоступна"
kill $GF_PID

echo -e "\n=== Проверка завершена ==="