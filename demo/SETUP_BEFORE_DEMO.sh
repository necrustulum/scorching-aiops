#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════
#  Scorching AIOps — Подготовка окружения (запустить ОДИН РАЗ перед demo)
#  Устанавливает: k3d + kubectl, создаёт кластер, запускает Ollama на хосте
# ═══════════════════════════════════════════════════════════════════════
set -euo pipefail

G='\033[0;32m' Y='\033[1;33m' C='\033[0;36m' R='\033[0;31m' W='\033[1;37m' NC='\033[0m'
ok(){ echo -e "  ${G}✓${NC} $1"; }
step(){ echo -e "  ${Y}⚙${NC} ${W}$1${NC}"; }
warn(){ echo -e "  ${Y}!${NC} $1"; }

echo -e "\n${C}═══════════════════════════════════════════════════════════════${NC}"
echo -e "${W}  Scorching AIOps — Подготовка окружения для demo${NC}"
echo -e "${C}═══════════════════════════════════════════════════════════════${NC}\n"

# ── 1. kubectl ──────────────────────────────────────────────────────
step "Проверка kubectl..."
if ! command -v kubectl &>/dev/null; then
    step "Установка kubectl..."
    curl -LO "https://dl.k8s.io/release/$(curl -Ls https://dl.k8s.io/release/stable.txt)/bin/linux/amd64/kubectl"
    chmod +x kubectl
    sudo mv kubectl /usr/local/bin/kubectl
    ok "kubectl установлен: $(kubectl version --client --short 2>/dev/null || kubectl version --client)"
else
    ok "kubectl уже есть: $(kubectl version --client --short 2>/dev/null | head -1)"
fi

# ── 2. k3d ─────────────────────────────────────────────────────────
step "Проверка k3d..."
if ! command -v k3d &>/dev/null; then
    step "Установка k3d..."
    wget -q -O - https://raw.githubusercontent.com/k3d-io/k3d/main/install.sh | bash
    ok "k3d установлен: $(k3d version)"
else
    ok "k3d уже есть: $(k3d version | head -1)"
fi

# ── 3. k3d кластер ─────────────────────────────────────────────────
step "Создание k3d кластера 'aiops'..."
if k3d cluster list 2>/dev/null | grep -q "aiops"; then
    warn "Кластер aiops уже существует — используем его"
    k3d kubeconfig merge aiops --kubeconfig-switch-context 2>/dev/null || true
else
    # Порты 30000-30100 проброшены на хост — нужно для NodePort сервисов
    k3d cluster create aiops \
        --port "30080:30080@server:0" \
        --port "30090:30090@server:0" \
        --wait
    ok "k3d кластер aiops создан"
fi

# Проверяем что кластер работает
kubectl config use-context k3d-aiops 2>/dev/null || true
echo ""
step "Статус кластера:"
kubectl get nodes
echo ""
ok "Kubernetes кластер готов: $(kubectl cluster-info 2>/dev/null | head -1)"

# ── 4. Namespaces ───────────────────────────────────────────────────
step "Создание namespace demo..."
kubectl create namespace demo --dry-run=client -o yaml | kubectl apply -f - 2>/dev/null
ok "Namespace demo готов"

# ── 5. Ollama на хосте с GPU ────────────────────────────────────────
step "Настройка Ollama на хосте..."
pkill -f "ollama serve" 2>/dev/null || true
sleep 2
OLLAMA_HOST="0.0.0.0:11434" OLLAMA_KEEP_ALIVE="60m" nohup ollama serve \
    > /tmp/ollama-serve.log 2>&1 &
sleep 5

if curl -sf http://localhost:11434/api/tags >/dev/null 2>&1; then
    ok "Ollama запущен: $(curl -sf http://localhost:11434/api/tags | python3 -c "import json,sys; m=json.load(sys.stdin)['models']; print(m[0]['name'] if m else 'нет моделей')" 2>/dev/null)"
else
    warn "Ollama не ответил — запусти вручную: OLLAMA_HOST=0.0.0.0:11434 ollama serve &"
fi

step "Загрузка модели qwen3.5:2b..."
ollama pull qwen3.5:2b 2>&1 | tail -1

# Прогрев модели — важно для быстрых ответов в demo
step "Прогрев модели (загрузка в VRAM, ~45s)..."
WARM=$(curl -s --max-time 120 http://localhost:11434/api/chat \
  -H "Content-Type: application/json" \
  -d '{"model":"qwen3.5:2b","stream":false,"think":false,
       "options":{"num_predict":20},
       "messages":[{"role":"user","content":"Скажи: готов"}]}' 2>/dev/null)
WARM_TEXT=$(echo "$WARM" | python3 -c "
import json,sys
d=json.load(sys.stdin)
# Check both content and thinking fields
t=d.get('message',{}).get('content','')
if not t: t=d.get('message',{}).get('thinking','')
if '</think>' in t: t=t.split('</think>')[-1]
print(t.strip()[:60] or 'модель загружена (пустой ответ при think:false — норма)')
" 2>/dev/null || echo "(ошибка парсинга)")
ok "Модель прогрета: '$WARM_TEXT'"

echo ""
echo -e "${C}═══════════════════════════════════════════════════════════════${NC}"
echo -e "${G}  Окружение готово! Теперь запускай:${NC}"
echo -e "${W}  cd demo && ./demo-e2e.sh${NC}"
echo -e "${C}═══════════════════════════════════════════════════════════════${NC}"
echo ""
echo -e "  Kubernetes:  kubectl get nodes"
echo -e "  Ollama:      curl http://localhost:11434/api/tags"
echo -e "  k3d кластер: k3d cluster list"
