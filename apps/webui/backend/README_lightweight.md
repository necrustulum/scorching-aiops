## 🚀 **МИНИМАЛЬНЫЙ ЗАПУСК (БЕЗ DOCKER, БЕЗ БД)**

### **ШАГ 1: Настроить pnpm workspace**[5][1]

```bash
cd /path/to/refact-agent

# Создать pnpm-workspace.yaml в корне проекта
cat > pnpm-workspace.yaml << 'EOF'
packages:
  - 'apps/webui/frontend'
  - 'apps/webui/backend'
EOF
```

***

### **ШАГ 2: Установить зависимости Frontend (pnpm)**

```bash
cd apps/webui/frontend

# Включить pnpm (если Node.js >= 16.13)
corepack enable
corepack prepare pnpm@latest --activate

# Установить только production зависимости (экономим трафик)
pnpm install --prod --shamefully-hoist

# ИЛИ если нужны dev зависимости:
pnpm install
```

**Если интернет ОЧЕНЬ медленный:**
```bash
# Установить offline (использует кеш)
pnpm install --offline --prefer-offline

# Показать прогресс
pnpm install --reporter=append-only
```

***

### **ШАГ 3: Установить Backend зависимости**

```bash
cd ../backend

# Создать виртуальное окружение
python3 -m venv venv
source venv/bin/activate  # Linux/Mac
# venv\Scripts\activate  # Windows

# Установить ТОЛЬКО нужные пакеты (без Kafka, без K8s)
pip install fastapi==0.115.5 \
  uvicorn[standard]==0.32.1 \
  pydantic==2.10.3 \
  httpx==0.28.1 \
  sse-starlette==2.2.1 \
  python-multipart==0.0.20
```

***

### **ШАГ 4: Создать Mock Backend (БЕЗ БД)**

Создайте `apps/webui/backend/main_lightweight.py`:

```python
"""
Lightweight FastAPI для локального тестирования БЕЗ Neo4j/ClickHouse/Kafka
"""

import asyncio
import json
import logging
from datetime import datetime, timedelta
from typing import List, Dict, Any
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sse_starlette.sse import EventSourceResponse
import random

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="AIOps Platform (Lightweight)", version="2.0.0-mock")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ============================================
# MOCK DATA
# ============================================

MOCK_NAMESPACES = ["default", "production", "staging", "development"]

MOCK_STATS = {
    "total_incidents": 156,
    "auto_resolved": 108,
    "human_intervention": 48,
    "autonomy_rate": 69.2,
    "avg_time_to_auto_fix_seconds": 287,
    "top_auto_fixes": [
        {"type": "pod_restart", "count": 45},
        {"type": "scale_deployment", "count": 32},
        {"type": "rollback_deployment", "count": 18},
        {"type": "increase_memory", "count": 13},
    ]
}

MOCK_HISTORY = [
    {
        "id": f"auto-{i}",
        "timestamp": (datetime.now() - timedelta(hours=i)).isoformat(),
        "incident_type": random.choice(["OOMKilled", "CrashLoopBackOff", "ImagePullError"]),
        "action_taken": random.choice(["restart_pod", "scale_up", "rollback"]),
        "success": random.choice([True, True, True, False]),
        "time_to_resolve_seconds": random.randint(60, 600),
        "service": f"webui-backend-{i % 3}"
    }
    for i in range(20)
]

MOCK_TIMELINE = [
    {"week": f"W{i}", "autonomy_rate": 50 + i * 3}
    for i in range(1, 8)
]

# ============================================
# ENDPOINTS
# ============================================

@app.get("/")
def root():
    return {
        "message": "AIOps Platform API (Lightweight Mock)",
        "version": "2.0.0-mock",
        "features": [
            "Real-time SSE Streaming",
            "K8s Mock API",
            "Predictive Alerts (mock)",
            "Self-Healing Stats (mock)",
        ],
        "mode": "LIGHTWEIGHT - No database required"
    }

@app.get("/api/health")
def health():
    return {
        "status": "healthy",
        "timestamp": datetime.now().isoformat(),
        "components": {
            "neo4j": "mock",
            "clickhouse": "mock",
            "sse_streaming": "enabled",
            "k8s_api": "mock",
            "predictive": "mock",
            "self_healing": "enabled"
        }
    }

# ============================================
# SSE STREAMING
# ============================================

@app.get("/api/devinfra/stream")
async def devinfra_stream(namespace: str = "default"):
    """Real-time SSE stream с mock событиями"""
    
    async def event_generator():
        # Connected event
        yield {
            "event": "connected",
            "data": json.dumps({"status": "connected", "namespace": namespace})
        }
        
        # Mock events каждые 5 секунд
        steps = ["observe", "analyze", "plan", "apply", "verify"]
        
        for i in range(100):  # Бесконечный цикл
            await asyncio.sleep(5)
            
            step = steps[i % len(steps)]
            status = "running" if i % 3 == 0 else "success"
            
            event_data = {
                "id": f"evt-{i}-{datetime.now().timestamp()}",
                "step": step,
                "status": status,
                "timestamp": datetime.now().isoformat(),
                "namespace": namespace,
                "details": {
                    "message": f"Executing {step} step",
                    "iteration": i
                }
            }
            
            yield {
                "event": "devinfra_update",
                "data": json.dumps(event_data)
            }
            
            # Heartbeat каждые 30 секунд
            if i % 6 == 0:
                yield {
                    "event": "heartbeat",
                    "data": json.dumps({"timestamp": datetime.now().isoformat()})
                }
    
    return EventSourceResponse(event_generator())

# ============================================
# K8S API (MOCK)
# ============================================

@app.get("/api/k8s/namespaces")
def list_namespaces():
    return {"namespaces": MOCK_NAMESPACES}

@app.post("/api/k8s/namespaces")
def create_namespace(payload: dict):
    name = payload.get("name")
    MOCK_NAMESPACES.append(name)
    logger.info(f"Created mock namespace: {name}")
    return {"status": "created", "name": name}

@app.delete("/api/k8s/namespaces/{name}")
def delete_namespace(name: str):
    if name in MOCK_NAMESPACES:
        MOCK_NAMESPACES.remove(name)
    return {"status": "deleted", "name": name}

@app.get("/api/k8s/resources/{kind}/{namespace}/{name}")
def get_resource(kind: str, namespace: str, name: str):
    mock_yaml = f"""apiVersion: apps/v1
kind: {kind.capitalize()}
metadata:
  name: {name}
  namespace: {namespace}
spec:
  replicas: 2
  selector:
    matchLabels:
      app: {name}
  template:
    metadata:
      labels:
        app: {name}
    spec:
      containers:
      - name: main
        image: nginx:latest
        ports:
        - containerPort: 80
"""
    return {
        "kind": kind,
        "namespace": namespace,
        "name": name,
        "yaml": mock_yaml,
        "data": {"replicas": 2, "image": "nginx:latest"}
    }

@app.post("/api/k8s/apply")
def apply_manifest(payload: dict):
    logger.info("Mock apply: " + str(payload))
    return {
        "status": "applied",
        "objects": ["deployment/test-app"],
        "namespace": payload.get("namespace", "default")
    }

# ============================================
# PREDICTIVE ALERTS (MOCK)
# ============================================

@app.get("/api/predictive/alerts")
def predictive_alerts():
    return [
        {
            "id": "pred-1",
            "type": "cpu_spike",
            "confidence": 0.82,
            "predicted_time": (datetime.now() + timedelta(minutes=10)).isoformat(),
            "affected_service": "webui-backend",
            "suggested_action": "Scale replicas from 2 to 4",
            "metrics": {
                "cpu_usage_trend": 0.88,
                "cpu_growth_rate": 0.12,
                "current_cpu_percent": 78
            }
        }
    ]

@app.post("/api/test/mock-prediction")
def trigger_mock_prediction():
    logger.info("Mock prediction triggered!")
    return {"status": "created", "alert_id": "pred-test-123"}

# ============================================
# SELF-HEALING STATS (MOCK)
# ============================================

@app.get("/api/self-healing/stats")
def self_healing_stats():
    return MOCK_STATS

@app.get("/api/self-healing/history")
def self_healing_history():
    return MOCK_HISTORY

@app.get("/api/self-healing/timeline")
def self_healing_timeline():
    return {"timeline": MOCK_TIMELINE}

# ============================================
# GITOPS (MOCK)
# ============================================

@app.post("/api/gitops/diff")
def gitops_diff(payload: dict):
    old = payload.get("old_manifest", "")
    new = payload.get("new_manifest", "")
    
    diff = f"""--- old.yaml
+++ new.yaml
@@ -5,7 +5,7 @@
   namespace: default
 spec:
-  replicas: 2
+  replicas: 3
   selector:
     matchLabels:
"""
    
    return {
        "diff": diff,
        "changes": {
            "additions": 1,
            "deletions": 1,
            "modifications": 1
        },
        "summary": "1 file changed, 1 insertion(+), 1 deletion(-)"
    }

@app.post("/api/gitops/commit")
def gitops_commit(payload: dict):
    logger.info(f"Mock commit: {payload.get('message')}")
    return {
        "status": "committed",
        "branch": payload.get("branch", "main"),
        "commit_sha": "abc123def456",
        "dry_run": payload.get("dry_run", True)
    }

# ============================================
# DEVINFRA AGENT (MOCK)
# ============================================

@app.post("/api/devinfra/plan")
def devinfra_plan(payload: dict):
    description = payload.get("description", "")
    
    mock_plan = {
        "apiVersion": "v1",
        "kind": "ConfigMap",
        "metadata": {"name": "test-config"},
        "data": {"key": "value"}
    }
    
    return {
        "incident_id": "inc-123",
        "description": description,
        "branch": "devinfra/inc-123",
        "plan": mock_plan,
        "raw": mock_plan
    }

@app.post("/api/devinfra/apply")
def devinfra_apply(payload: dict):
    dry_run = payload.get("dryrun", True)
    
    return {
        "incident_id": "inc-123",
        "branch": "devinfra/inc-123",
        "status": "validation_passed" if dry_run else "applied",
        "remediation_success": not dry_run,
        "applied_objects": [] if dry_run else ["configmap/test-config"]
    }

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
```

***

### **ШАГ 5: Запустить Backend**

```bash
cd apps/webui/backend

# Активировать venv если еще не активирован
source venv/bin/activate

# Запустить lightweight версию
uvicorn main_lightweight:app --reload --port 8000

# Должно появиться:
# INFO: Uvicorn running on http://0.0.0.0:8000
# INFO: Application startup complete
```

**Проверка:**
```bash
curl http://localhost:8000/
curl http://localhost:8000/api/health
```

***

### **ШАГ 6: Запустить Frontend (pnpm)**[4]

```bash
# В НОВОМ терминале
cd apps/webui/frontend

# Настроить переменные окружения
cat > .env.local << 'EOF'
NEXT_PUBLIC_API_URL=http://localhost:8000
EOF

# Запустить dev server
pnpm dev

# Должно появиться:
# ▲ Next.js 15.1.3
# - Local: http://localhost:3003
```

**Открыть браузер:** http://localhost:3003

***

## ✅ **БЫСТРАЯ ПРОВЕРКА (5 минут)**

### **1. Проверить Backend API**
```bash
# Health check
curl http://localhost:8000/api/health

# SSE stream (оставить висеть - должны идти события)
curl -N http://localhost:8000/api/devinfra/stream

# K8s namespaces
curl http://localhost:8000/api/k8s/namespaces

# Self-healing stats
curl http://localhost:8000/api/self-healing/stats

# Predictive alerts
curl http://localhost:8000/api/predictive/alerts
```

***

### **2. Проверить Frontend UI**

Открыть в браузере:

1. **Главная:** http://localhost:3003
2. **DevInfra Agent:** http://localhost:3003/devinfra
3. **🔥 LIVE MONITOR:** http://localhost:3003/devinfra/live
4. **Autonomous Dashboard:** http://localhost:3003/autonomous
5. **API Docs:** http://localhost:8000/docs

***

### **3. Тест SSE Streaming (в браузере Console)**

Открыть http://localhost:3003/devinfra/live и в Console:

```javascript
// Проверить что SSE работает
const es = new EventSource('http://localhost:8000/api/devinfra/stream');

es.addEventListener('devinfra_update', (e) => {
  console.log('📡 Event received:', JSON.parse(e.data));
});

es.addEventListener('heartbeat', () => {
  console.log('💓 Heartbeat');
});

// Через 5 секунд должны идти события!
```

***

### **4. Тест Namespace Selector**

1. Открыть http://localhost:3003/devinfra
2. Кликнуть на dropdown "default"
3. Нажать **"+ Create New Namespace"**
4. Ввести `test-namespace`
5. Проверить что создался:
   ```bash
   curl http://localhost:8000/api/k8s/namespaces
   # Должен быть в списке "test-namespace"
   ```

***

### **5. Тест Predictive Alert**

```bash
# Триггернуть mock alert
curl -X POST http://localhost:8000/api/test/mock-prediction
```

Открыть http://localhost:3003 - через 30 секунд должен появиться **toast с предупреждением**.

***

## 📊 **ПРОВЕРКА ЧТО ВСЕ ФАЙЛЫ НА МЕСТЕ**

```bash
cd /path/to/refact-agent

# Backend (должно быть 6 файлов)
ls -la apps/webui/backend/ | grep -E "devinfra_stream|k8s_api|predictive|self_healing|gitops|main_lightweight"

# Frontend (должно быть 9 файлов)
find apps/webui/frontend -name "*.tsx" -o -name "*.ts" | grep -E "live|NamespaceSelector|ResourceInspector|autonomous|PredictiveAlert|GitOpsDiff|useSSE"

# pnpm workspace
cat pnpm-workspace.yaml
```

***

## 🐛 **Если что-то не работает**

### **Backend не запускается**
```bash
cd apps/webui/backend

# Проверить Python версию (нужен >= 3.10)
python3 --version

# Переустановить зависимости
pip install --upgrade pip
pip install fastapi uvicorn sse-starlette httpx
```

***

### **Frontend ошибки с pnpm**
```bash
cd apps/webui/frontend

# Очистить кеш
pnpm store prune
rm -rf node_modules .next

# Переустановить
pnpm install --force

# Если pnpm не работает, используй npm:
npm install
npm run dev
```

***

### **SSE не подключается**
```bash
# Проверить CORS в консоли браузера
# Должно быть: Access-Control-Allow-Origin: *

# Проверить что backend слушает на 0.0.0.0
netstat -tlnp | grep 8000

# Или:
lsof -i :8000
```

***

### **Порты заняты**
```bash
# Найти процесс на порту 8000
lsof -ti:8000 | xargs kill -9

# Найти процесс на порту 3003
lsof -ti:3003 | xargs kill -9
```

***

## 📦 **Альтернатива: pnpm Scripts**

Создайте `package.json` в корне проекта:

```json
{
  "name": "aiops-platform-monorepo",
  "private": true,
  "scripts": {
    "dev:backend": "cd apps/webui/backend && uvicorn main_lightweight:app --reload --port 8000",
    "dev:frontend": "cd apps/webui/frontend && pnpm dev",
    "dev": "pnpm run dev:backend & pnpm run dev:frontend",
    "test:api": "curl http://localhost:8000/api/health",
    "test:sse": "curl -N http://localhost:8000/api/devinfra/stream"
  }
}
```

Теперь можно запустить одной командой:
```bash
pnpm dev
```

***

## ⚡ **ИТОГО: Минимальный старт**

```bash
# 1. Backend
cd apps/webui/backend
python3 -m venv venv && source venv/bin/activate
pip install fastapi uvicorn sse-starlette httpx
uvicorn main_lightweight:app --reload --port 8000

# 2. Frontend (в новом терминале)
cd apps/webui/frontend
corepack enable && corepack prepare pnpm@latest --activate
pnpm install
pnpm dev

# 3. Открыть http://localhost:3003/devinfra/live
```

**Все работает БЕЗ Docker, БЕЗ Neo4j, БЕЗ ClickHouse!** 🎉

Нужна помощь с конкретной ошибкой?

[1](https://pnpm.io/workspaces)
[2](https://jsdev.space/complete-monorepo-guide/)
[3](https://github.com/fastapi/full-stack-fastapi-template/issues/464)
[4](https://prototypr.io/note/nextjs-standalone-build-local-production)
[5](https://www.wisp.blog/blog/how-to-bootstrap-a-monorepo-with-pnpm-a-complete-guide)
[6](https://ppl-ai-file-upload.s3.amazonaws.com/web/direct-files/attachments/156408160/ef4e2311-0329-4507-98eb-9fcc5ed6ee65/vkr-core-files-dump.txt)
[7](https://ppl-ai-file-upload.s3.amazonaws.com/web/direct-files/attachments/156408160/520e3e00-25dd-4cb8-9dc3-3cf79f493023/Chego-ne-khvataet-iz-TZ-i-zamechanii_-Chego-ne-khvataet.md)
[8](https://ppl-ai-file-upload.s3.amazonaws.com/web/direct-files/attachments/156408160/e82d2b69-2878-41b6-8068-81de1ccefc05/Instruktsionnaia-karta-k-KR.xlsx)
[9](https://ppl-ai-file-upload.s3.amazonaws.com/web/direct-files/attachments/images/156408160/5d839a77-9e3c-4ef4-bb25-5f6d81123c5d/Snimok-ekrana-2025-12-30-135119.jpg)
[10](https://ppl-ai-file-upload.s3.amazonaws.com/web/direct-files/attachments/156408160/9d1a60f9-1f24-43ad-ace0-2da721ae4600/aiops-vkr-project.txt)
[11](https://ppl-ai-file-upload.s3.amazonaws.com/web/direct-files/attachments/156408160/6891e085-babd-4c39-b618-e4c9dd3389e5/paste.txt)
[12](https://ppl-ai-file-upload.s3.amazonaws.com/web/direct-files/attachments/156408160/e56f2e56-eb30-4ae5-a729-3fc3571574e8/paste.txt)
[13](https://arxiv.org/pdf/2203.13737.pdf)
[14](https://www.mdpi.com/2073-4409/13/15/1266)
[15](https://pmc.ncbi.nlm.nih.gov/articles/PMC11175795/)
[16](https://dev.to/vinomanick/create-a-monorepo-using-pnpm-workspace-1ebn)
[17](https://nx.dev/blog/setup-a-monorepo-with-pnpm-workspaces-and-speed-it-up-with-nx)
[18](https://dev.to/aimes/set-up-a-monorepo-using-pnpm-workspace-d2a)
[19](https://deepnote.com/blog/ultimate-guide-to-fastapi-library-in-python)
[20](https://www.dhiwise.com/post/how-to-effectively-nextjs-run-production-build-locally)
