#!/bin/bash
set -e

echo "📦 Installing CRDs from local backup..."

# Создаем локальные файлы CRD как резерв
mkdir -p crds

# Tetragon CRDs (основные)
cat > crds/tetragon-crds.yaml << 'EOF'
apiVersion: apiextensions.k8s.io/v1
kind: CustomResourceDefinition
metadata:
  name: tracingpolicies.cilium.io
spec:
  group: cilium.io
  names:
    kind: TracingPolicy
    listKind: TracingPolicyList
    plural: tracingpolicies
    singular: tracingpolicy
  scope: Cluster
  versions:
  - name: v1alpha1
    served: true
    storage: true
    schema:
      openAPIV3Schema:
        type: object
        x-kubernetes-preserve-unknown-fields: true
---
apiVersion: apiextensions.k8s.io/v1
kind: CustomResourceDefinition
metadata:
  name: tracingpoliciesnamespaced.cilium.io
spec:
  group: cilium.io
  names:
    kind: TracingPolicyNamespaced
    listKind: TracingPolicyNamespacedList
    plural: tracingpoliciesnamespaced
    singular: tracingpolicynamespaced
  scope: Namespaced
  versions:
  - name: v1alpha1
    served: true
    storage: true
    schema:
      openAPIV3Schema:
        type: object
        x-kubernetes-preserve-unknown-fields: true
EOF

# OpenTelemetry CRDs (основные)
cat > crds/opentelemetry-crds.yaml << 'EOF'
apiVersion: apiextensions.k8s.io/v1
kind: CustomResourceDefinition
metadata:
  name: opentelemetrycollectors.opentelemetry.io
spec:
  group: opentelemetry.io
  names:
    kind: OpenTelemetryCollector
    listKind: OpenTelemetryCollectorList
    plural: opentelemetrycollectors
    singular: opentelemetrycollector
  scope: Namespaced
  versions:
  - name: v1alpha1
    served: true
    storage: true
    schema:
      openAPIV3Schema:
        type: object
        x-kubernetes-preserve-unknown-fields: true
---
apiVersion: apiextensions.k8s.io/v1
kind: CustomResourceDefinition
metadata:
  name: instrumentations.opentelemetry.io
spec:
  group: opentelemetry.io
  names:
    kind: Instrumentation
    listKind: InstrumentationList
    plural: instrumentations
    singular: instrumentation
  scope: Namespaced
  versions:
  - name: v1alpha1
    served: true
    storage: true
    schema:
      openAPIV3Schema:
        type: object
        x-kubernetes-preserve-unknown-fields: true
EOF

kubectl apply -f crds/

echo "✅ Local CRDs installed"