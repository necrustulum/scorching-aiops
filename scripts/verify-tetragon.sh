#!/bin/bash
set -e

echo "🔍 Verifying Tetragon installation..."

# Check CRDs
echo "1. Checking CRDs..."
kubectl get crd tracingpolicies.cilium.io
kubectl get crd tracingpoliciesnamespaced.cilium.io

# Check Tetragon pods
echo "2. Checking Tetragon pods..."
kubectl -n kube-system get pods -l app.kubernetes.io/name=tetragon

# Check TracingPolicies
echo "3. Checking TracingPolicies..."
kubectl get tracingpolicies

# Check logs
echo "4. Checking Tetragon logs..."
kubectl -n kube-system logs -l app.kubernetes.io/name=tetragon --tail=10

echo "✅ Tetragon verification completed"