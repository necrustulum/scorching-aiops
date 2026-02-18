#!/bin/bash
set -e

echo "🧪 QUICK VALIDATION TESTS"

# 1. Проверка структуры репозитория
echo "1. Repository structure..."
[ -f "install.sh" ] || { echo "❌ install.sh missing"; exit 1; }
[ -f "install.ps1" ] || { echo "❌ install.ps1 missing"; exit 1; }
[ -f "README.md" ] || { echo "❌ README.md missing"; exit 1; }
[ -d "apps" ] || { echo "❌ apps/ directory missing"; exit 1; }
[ -d "apps/bootstrap" ] || { echo "❌ apps/bootstrap missing"; exit 1; }

echo "✅ Repository structure OK"

# 2. Валидация YAML
echo "2. YAML validation..."
for file in $(find . -name "*.yaml" -o -name "*.yml"); do
    if ! kubectl apply --dry-run=client -f "$file" > /dev/null 2>&1; then
        echo "❌ Invalid YAML: $file"
        exit 1
    fi
done
echo "✅ All YAML files valid"

# 3. Проверка скриптов
echo "3. Script validation..."
bash -n install.sh || { echo "❌ install.sh syntax error"; exit 1; }
find . -name "*.sh" -exec bash -n {} \; || { echo "❌ Shell script syntax error"; exit 1; }

echo "✅ Script syntax OK"

# 4. Проверка Docker
echo "4. Docker test..."
docker run --rm hello-world > /dev/null || { echo "❌ Docker not working"; exit 1; }
echo "✅ Docker OK"

# 5. Быстрый Kind тест
echo "5. Quick Kind test..."
cat > test-kind.yaml << EOF
apiVersion: v1
kind: ConfigMap
metadata:
  name: quick-test
  namespace: default
data:
  test: "ok"
EOF

kind create cluster --name quick-test --wait 1m || { echo "❌ Kind cluster failed"; exit 1; }
kubectl apply -f test-kind.yaml || { echo "❌ kubectl apply failed"; exit 1; }
kubectl delete -f test-kind.yaml || { echo "❌ kubectl delete failed"; exit 1; }
kind delete cluster --name quick-test || { echo "❌ Kind delete failed"; exit 1; }
rm test-kind.yaml

echo "✅ Kind cluster test OK"

# ИСПРАВЛЕНИЕ: было: echo "`n🎉 QUICK VALIDATION COMPLETED SUCCESSFULLY"
#   → незакрытый backtick запускал subshell и ломал скрипт
echo $'\n🎉 QUICK VALIDATION COMPLETED SUCCESSFULLY'
