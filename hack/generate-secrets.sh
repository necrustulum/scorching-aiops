#!/bin/bash
set -e

echo "🔐 Generating production secrets..."

# Create secrets directory if it doesn't exist
mkdir -p .secrets/production

# Generate secure passwords
GRAFANA_PASSWORD=$(openssl rand -base64 16)
NEO4J_PASSWORD=$(openssl rand -base64 16)
CLICKHOUSE_PASSWORD=$(openssl rand -base64 16)
ARGOCD_PASSWORD=$(openssl rand -base64 16)

# Store passwords in temporary files (to be used with sealed-secrets)
cat > .secrets/production/passwords.env << EOF
GRAFANA_PASSWORD=$GRAFANA_PASSWORD
NEO4J_PASSWORD=$NEO4J_PASSWORD
CLICKHOUSE_PASSWORD=$CLICKHOUSE_PASSWORD
ARGOCD_PASSWORD=$ARGOCD_PASSWORD
EOF

# Generate base64 encoded values for direct secret creation
echo "GRAFANA_PASSWORD_B64: $(echo -n "$GRAFANA_PASSWORD" | base64 -w 0)"
echo "NEO4J_PASSWORD_B64: $(echo -n "$NEO4J_PASSWORD" | base64 -w 0)" 
echo "CLICKHOUSE_PASSWORD_B64: $(echo -n "$CLICKHOUSE_PASSWORD" | base64 -w 0)"
echo "ARGOCD_PASSWORD_B64: $(echo -n "$ARGOCD_PASSWORD" | base64 -w 0)"

echo "✅ Secrets generated in .secrets/production/passwords.env"
echo "⚠️  Add this file to .gitignore and store securely!"