#!/bin/bash
set -e

echo "🚀 FULL TEST SUITE - AIOps Platform"

# 0. Проверка CRD
echo "0. Checking CRDs..."
kubectl get crd tracingpolicies.cilium.io || {
  echo "Installing missing CRDs..."
  kubectl apply -f https://raw.githubusercontent.com/cilium/tetragon/main/crds/crds.yaml
  kubectl apply -f https://github.com/open-telemetry/opentelemetry-operator/releases/latest/download/opentelemetry-operator.yaml
  sleep 10
}

# 1. Creating test cluster...
echo "1. Creating test cluster..."
kind create cluster \
  --name aiops-test \
  --config - <<EOF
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
    hostPort: 80
    protocol: TCP
  - containerPort: 443
    hostPort: 443
    protocol: TCP
  - containerPort: 30007
    hostPort: 30007
    protocol: TCP
EOF

# 2. Installing ArgoCD...
echo "2. Installing ArgoCD..."
kubectl create namespace argocd --dry-run=client -o yaml | kubectl apply -f -
kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml

# Wait for Argo CD
echo "⏳ Waiting for Argo CD to be ready..."
kubectl wait -n argocd --for=condition=available deployment/argocd-server --timeout=300s
kubectl wait -n argocd --for=condition=available deployment/argocd-repo-server --timeout=300s

# 3. Applying platform configuration...
echo "3. Applying platform configuration..."
kubectl apply -f apps/bootstrap/

# 4. Waiting for applications to sync...
echo "4. Waiting for applications to sync..."
TIMEOUT=600
START_TIME=$(date +%s)
while [ $(($(date +%s) - $START_TIME)) -lt $TIMEOUT ]; do
  SYNC_STATUS=$(kubectl get applications -n argocd -o jsonpath='{range .items[*]}{.metadata.name}{"\t"}{.status.sync.status}{"\t"}{.status.health.status}{"\n"}{end}')
  echo "Current status:"
  echo "$SYNC_STATUS"
  
  # Check if all applications are synced and healthy
  if echo "$SYNC_STATUS" | grep -q "OutOfSync\|Unknown\|Missing"; then
    echo "⏳ Still waiting for applications to sync..."
    sleep 30
  else
    echo "✅ All applications synced successfully!"
    break
  fi
done

# Final status check
if [ $(($(date +%s) - $START_TIME)) -ge $TIMEOUT ]; then
  echo "❌ Application synchronization - FAILED (timeout: ${TIMEOUT}s)"
  exit 1
fi

echo "🎉 FULL TEST SUITE COMPLETED SUCCESSFULLY!"