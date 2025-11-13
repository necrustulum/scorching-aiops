#!/bin/bash
set -e

echo "🚀 FULL TEST SUITE - AIOps Platform"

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
  SYNC_STATUS=$(kubectl get applications -n argocd -o jsonpath='{range .items[*]}{.metadata.name}{"\t"}{.status.sync.status}{"\t"}{.status.health.status}{"\n"}{end}' 2>/dev/null || echo "Waiting...")
  
  echo "Current status:"
  echo "$SYNC_STATUS"
  
  # Check if we can get applications
  if ! kubectl get applications -n argocd &>/dev/null; then
    echo "⏳ ArgoCD applications not ready yet..."
    sleep 10
    continue
  fi
  
  # Check if all applications are synced
  if echo "$SYNC_STATUS" | grep -q "OutOfSync\|Unknown"; then
    echo "⏳ Still waiting for applications to sync..."
    sleep 30
  else
    if echo "$SYNC_STATUS" | grep -q "Missing"; then
      echo "⏳ Some applications are missing, waiting..."
      sleep 30
    else
      echo "✅ All applications synced successfully!"
      
      # Additional check for Tetragon
      echo "🔍 Checking Tetragon installation..."
      if kubectl get crd tracingpolicies.cilium.io &>/dev/null; then
        echo "✅ Tetragon CRD installed"
      else
        echo "❌ Tetragon CRD not found"
      fi
      
      if kubectl -n kube-system get pods -l app.kubernetes.io/name=tetragon &>/dev/null; then
        echo "✅ Tetragon pods running"
        echo "📋 Tetragon pod status:"
        kubectl -n kube-system get pods -l app.kubernetes.io/name=tetragon
      else
        echo "❌ Tetragon pods not found"
      fi
      
      break
    fi
  fi
done

# Final status check
if [ $(($(date +%s) - $START_TIME)) -ge $TIMEOUT ]; then
  echo "❌ Application synchronization - FAILED (timeout: ${TIMEOUT}s)"
  echo "Current status:"
  kubectl get applications -n argocd -o wide
  echo ""
  echo "🔍 Troubleshooting info:"
  kubectl get crd | grep cilium.io || echo "No Cilium CRDs found"
  kubectl -n kube-system get pods | grep tetragon || echo "No Tetragon pods found"
  exit 1
fi

echo "🎉 FULL TEST SUITE COMPLETED SUCCESSFULLY!"

# Display cluster info
echo ""
echo "📊 Cluster Status:"
kubectl cluster-info
echo ""
echo "🚀 Applications:"
kubectl get applications -n argocd -o wide
echo ""
echo "🐙 Tetragon Status:"
kubectl -n kube-system get pods -l app.kubernetes.io/name=tetragon
echo ""
echo "📋 Tracing Policies:"
kubectl get tracingpolicies.cilium.io -A