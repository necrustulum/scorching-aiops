#!/bin/sh
set -e

echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "🚀 AIOps Frontend Starting"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "📍 Environment: ${NODE_ENV:-production}"
echo "🔗 API URL: ${NEXT_PUBLIC_API_URL:-/api}"
echo "🌐 Backend: ${NEXT_PUBLIC_BACKEND_URL:-http://webui-backend:8000}"

# No need to inject into files - we use /api/env endpoint [web:475]

echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "✅ Frontend Ready on port ${PORT:-3000}"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"

# Execute CMD
exec "$@"
