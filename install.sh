#!/bin/bash
set -e

# --- Проверка зависимостей ---
for cmd in kubectl helm kind; do
    if ! command -v $cmd &> /dev/null; then
        echo "Ошибка: '$cmd' не найден. Пожалуйста, установите его."
        exit 1
    fi
done

# --- Настройки ---
CLUSTER_NAME="refact-platform"
NAMESPACE="argocd"

echo "--- [1/5] Создание Kubernetes кластера с kind ---"
if kind get clusters | grep -q "$CLUSTER_NAME"; then
    echo "Кластер '$CLUSTER_NAME' уже существует. Пропускаем создание."
else
    kind create cluster --name "$CLUSTER_NAME"
fi
kubectl cluster-info --context kind-$CLUSTER_NAME

echo "--- [2/5] Установка Argo CD ---"
kubectl create namespace $NAMESPACE --dry-run=client -o yaml | kubectl apply -f -
kubectl apply -n $NAMESPACE -f platform/argocd/install.yaml

echo "--- [3/5] Ожидание готовности Argo CD ---"
kubectl wait --for=condition=available --timeout=300s deployment/argocd-server -n $NAMESPACE

echo "--- [4/5] Применение Bootstrap-приложений ---"
kubectl apply -f platform/bootstrap/root-app.yaml

echo "--- [5/5] Получение пароля от Argo CD ---"
echo "Пароль для admin:"
kubectl -n $NAMESPACE get secret argocd-initial-admin-secret -o jsonpath="{.data.password}" | base64 -d; echo

echo ""
echo "============================================================"
echo "✅ Установка завершена!"
echo "============================================================"
echo "Чтобы получить доступ к Argo CD UI, выполните:"
echo "kubectl port-forward svc/argocd-server -n $NAMESPACE 8080:443"
echo "Затем откройте https://localhost:8080 в браузере."
echo "Логин: admin"
echo "Пароль: (см. выше)"
echo ""
echo "Argo CD начнет развертывать все приложения из директории 'apps/'"
echo "============================================================"
