#!/bin/bash
set -e

REGISTRY="${REGISTRY:-ghcr.io/necrustulum}"
TAG="${TAG:-latest}"

echo "🚀 AIOps Platform Deployment Script"
echo "======================================"
echo "Registry: $REGISTRY"
echo "Tag: $TAG"
echo ""

# Colors
GREEN='\033[0;32m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

step() {
    echo -e "${BLUE}▶ $1${NC}"
}

success() {
    echo -e "${GREEN}✓ $1${NC}"
}

# Step 1: Build aiops-operator
step "Building aiops-operator..."
cd services/aiops-operator
make docker-build IMG=$REGISTRY/aiops-operator:$TAG
success "Operator built"

# Step 2: Build all Python services
step "Building Python services..."
cd ../..
PYTHON_SERVICES="aiops-causal aiops-chaos aiops-forecasting aiops-multi-agent aiops-orchestrator"

for service in $PYTHON_SERVICES; do
    step "Building $service..."
    docker build -t $REGISTRY/$service:$TAG services/$service/
    success "$service built"
done

# Step 3: Build Go services
step "Building Go services..."
GO_SERVICES="aiops-correlator ebpf-metrics-bridge remediation-controller"

for service in $GO_SERVICES; do
    step "Building $service..."
    cd services/$service
    docker build -t $REGISTRY/$service:$TAG .
    cd ../..
    success "$service built"
done

# Step 4: Push all images
step "Pushing all images to registry..."
read -p "Push images to $REGISTRY? (y/n) " -n 1 -r
echo
if [[ $REPLY =~ ^[Yy]$ ]]; then
    docker images | grep "$REGISTRY" | awk '{print $1":"$2}' | xargs -I {} docker push {}
    success "All images pushed"
fi

# Step 5: Deploy to Kubernetes
step "Deploying to Kubernetes..."
kubectl create namespace aiops-system --dry-run=client -o yaml | kubectl apply -f -

# Install CRDs first
cd services/aiops-operator
make install
success "CRDs installed"

# Deploy operator
make deploy IMG=$REGISTRY/aiops-operator:$TAG
success "Operator deployed"

# Deploy other services
cd ../..
for deployment in $(find services -name 'deployment.yaml' -path '*/k8s/*'); do
    step "Applying $deployment..."
    kubectl apply -f $deployment
done

success "Deployment complete!"

echo ""
echo "📊 Check status with:"
echo "   kubectl get pods -n aiops-system"
echo "   kubectl get selfhealingpolicies -n aiops-system"
