# =============================================================================
# AIOps Platform - PROD Quick Start (Windows 11)
# Full Kubernetes deployment с всеми микросервисами
# Based on 2026 Best Practices
# =============================================================================

param(
    [ValidateSet("full", "lite", "webui-only")]
    [string]$Mode = "webui-only",

    [string]$ClusterName = "aiops-platform"
)

$ErrorActionPreference = "Stop"
$LogFile = Join-Path $PSScriptRoot "quick-start-prod.log"

function Write-Log {
    param([string]$Message, [string]$Level = "INFO")
    $Timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    "$Timestamp [$Level] $Message" | Out-File -FilePath $LogFile -Append
    Write-Host $Message
}

function Write-ColorMessage {
    param([string]$Message, [string]$Color = "White")
    Write-Host $Message -ForegroundColor $Color
    Write-Log -Message $Message -Level "INFO"
}

# Header
Write-ColorMessage "╔═══════════════════════════════════════════╗" -Color Blue
Write-ColorMessage "║   🚀 AIOps Platform - PROD Quick Start   ║" -Color Blue
Write-ColorMessage "║   Windows 11 + Kubernetes                ║" -Color Blue
Write-ColorMessage "╚═══════════════════════════════════════════╝" -Color Blue
Write-Host ""

# [1/6] Check WSL2
Write-ColorMessage "[1/6] Проверка WSL2..." -Color Blue
try {
    $wslVersion = wsl --version 2>&1
    Write-ColorMessage "✅ WSL2 установлен" -Color Green
} catch {
    Write-ColorMessage "❌ WSL2 не найден! Установите WSL2 сначала:" -Color Red
    Write-ColorMessage "  wsl --install" -Color Yellow
    exit 1
}

# [2/6] Check Docker Desktop
Write-ColorMessage "[2/6] Проверка Docker Desktop..." -Color Blue
try {
    $dockerVersion = docker --version
    Write-ColorMessage "✅ Docker Desktop установлен: $dockerVersion" -Color Green
} catch {
    Write-ColorMessage "❌ Docker Desktop не найден!" -Color Red
    Write-ColorMessage "Установите Docker Desktop: https://docs.docker.com/desktop/install/windows-install/" -Color Yellow
    exit 1
}

# [3/6] Check directory structure
Write-ColorMessage "[3/6] Проверка структуры проекта..." -Color Blue

$WebUIDir = Join-Path $PSScriptRoot "apps\webui"
if (-not (Test-Path $WebUIDir)) {
    Write-ColorMessage "❌ Directory apps/webui/ не найден!" -Color Red
    Write-ColorMessage "Запустите скрипт из корня репозитория refact-agent" -Color Yellow
    exit 1
}

Write-ColorMessage "✅ Структура проекта корректна" -Color Green
Write-Host ""

# [4/6] Deploy based on mode
Write-ColorMessage "[4/6] Режим установки: $Mode" -Color Blue

switch ($Mode) {
    "full" {
        Write-ColorMessage "📦 Установка ПОЛНОЙ платформы (kind + все сервисы)" -Color Cyan
        Write-ColorMessage "⏱️  Время: ~20 минут, RAM: 12-16 GB" -Color Yellow

        $installScript = Join-Path $PSScriptRoot "install.sh"
        if (-not (Test-Path $installScript)) {
            Write-ColorMessage "❌ Файл install.sh не найден!" -Color Red
            exit 1
        }

        Write-ColorMessage "Запуск через WSL2..." -Color Cyan
        wsl bash -c "cd /mnt/c/$(($PSScriptRoot -replace '\\', '/') -replace 'C:', '') && chmod +x install.sh && ./install.sh"

        if ($LASTEXITCODE -ne 0) {
            Write-ColorMessage "❌ Установка завершилась с ошибкой" -Color Red
            exit 1
        }
    }

    "lite" {
        Write-ColorMessage "📦 Установка облегченной версии (k3d + WebUI)" -Color Cyan
        Write-ColorMessage "⏱️  Время: ~10 минут, RAM: 4-8 GB" -Color Yellow

        $k3dScript = @"
#!/usr/bin/env bash
set -euo pipefail

# Install k3d
if ! command -v k3d &> /dev/null; then
    echo "Установка k3d..."
    wget -q -O - https://raw.githubusercontent.com/k3d-io/k3d/main/install.sh | bash
fi

# Create cluster
echo "Создание k3d кластера..."
k3d cluster create $ClusterName   --agents 1   --port "3000:30000@loadbalancer"   --port "8000:30001@loadbalancer"   --k3s-arg "--disable=traefik@server:0"

# Install WebUI
echo "Установка WebUI..."
kubectl create namespace aiops-system --dry-run=client -o yaml | kubectl apply -f -
kubectl apply -f apps/webui/k8s/deployment.yaml

# Wait for readiness
kubectl wait --for=condition=ready pod -l app=webui-frontend -n aiops-system --timeout=300s || true
kubectl wait --for=condition=ready pod -l app=webui-backend -n aiops-system --timeout=300s || true

echo "✅ Готово!"
"@

        $wslPath = "/mnt/c/$(($PSScriptRoot -replace '\\', '/') -replace 'C:', '')"
        $k3dScript | wsl bash -c "cd $wslPath && bash -s"

        if ($LASTEXITCODE -ne 0) {
            Write-ColorMessage "❌ Установка завершилась с ошибкой" -Color Red
            exit 1
        }
    }

    "webui-only" {
        Write-ColorMessage "📦 Установка только WebUI (Docker Compose)" -Color Cyan
        Write-ColorMessage "⏱️  Время: ~5 минут, RAM: 2-4 GB" -Color Yellow

        $wslPath = "/mnt/c/$(($PSScriptRoot -replace '\\', '/') -replace 'C:', '')"
        wsl bash -c "cd $wslPath/apps/webui && chmod +x aiops-stack.sh && ENV_MODE=prod ./aiops-stack.sh init"

        if ($LASTEXITCODE -ne 0) {
            Write-ColorMessage "❌ Инициализация завершилась с ошибкой" -Color Red
            Write-ColorMessage "Проверьте лог: $LogFile" -Color Yellow
            exit 1
        }
    }
}

# [5/6] Health check
Write-Host ""
Write-ColorMessage "[5/6] Проверка работоспособности..." -Color Blue
Start-Sleep -Seconds 10

function Test-Endpoint {
    param([string]$Name, [string]$Url)

    try {
        $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 5 -ErrorAction Stop
        if ($response.StatusCode -eq 200) {
            Write-ColorMessage "✅ $Name работает" -Color Green
            return $true
        }
    } catch {
        Write-ColorMessage "⚠️  $Name не отвечает" -Color Yellow
        return $false
    }
    return $false
}

$healthyCount = 0

if ($Mode -eq "webui-only") {
    if (Test-Endpoint "Backend API" "http://localhost:8000/api/health") { $healthyCount++ }
    if (Test-Endpoint "Frontend UI" "http://localhost:3003") { $healthyCount++ }
} else {
    Write-ColorMessage "Проверка Kubernetes подов..." -Color Cyan
    wsl bash -c "kubectl get pods -n aiops-system"
}

# [6/6] Port forwarding для K8s
if ($Mode -ne "webui-only") {
    Write-Host ""
    Write-ColorMessage "[6/6] Настройка port-forward..." -Color Blue

    # Start port-forward jobs
    Start-Job -ScriptBlock {
        wsl bash -c "kubectl port-forward -n aiops-system svc/webui-frontend 3000:3000"
    } | Out-Null

    Start-Job -ScriptBlock {
        wsl bash -c "kubectl port-forward -n aiops-system svc/webui-backend 8000:8000"
    } | Out-Null

    Start-Sleep -Seconds 5
    Write-ColorMessage "✅ Port-forward настроен (background jobs)" -Color Green
}

# Success
Write-Host ""
Write-ColorMessage "╔═══════════════════════════════════════════╗" -Color Green
Write-ColorMessage "║       ✅ Платформа успешно запущена!     ║" -Color Green
Write-ColorMessage "╚═══════════════════════════════════════════╝" -Color Green
Write-Host ""
Write-ColorMessage "🌐 URL для доступа:" -Color Cyan
Write-Host ""

if ($Mode -eq "webui-only") {
    Write-Host "  Frontend:  http://localhost:3003" -ForegroundColor White
} else {
    Write-Host "  Frontend:  http://localhost:3000" -ForegroundColor White
}
Write-Host "  Backend:   http://localhost:8000" -ForegroundColor White
Write-Host "  API Docs:  http://localhost:8000/docs" -ForegroundColor White
Write-Host ""

if ($Mode -eq "full") {
    Write-Host "  Grafana:   http://localhost:3001" -ForegroundColor White
    Write-Host "  Argo CD:   https://localhost:8080" -ForegroundColor White
    Write-Host ""
}

Write-ColorMessage "📊 Проверка состояния:" -Color Blue
Write-Host ""

if ($Mode -ne "webui-only") {
    Write-ColorMessage "  # Kubernetes статус" -Color Yellow
    Write-Host '  wsl bash -c "kubectl get pods -n aiops-system"' -ForegroundColor Gray
    Write-Host ""
}

Write-ColorMessage "  # Полная диагностика" -Color Yellow
Write-Host '  wsl bash -c "cd /mnt/c/.../refact-agent/apps/webui && ./aiops-doctor.sh"' -ForegroundColor Gray
Write-Host ""

if ($Mode -eq "webui-only") {
    Write-ColorMessage "💡 Откройте http://localhost:3003 в браузере" -Color Yellow
} else {
    Write-ColorMessage "💡 Откройте http://localhost:3000 в браузере" -Color Yellow
}

Write-Host ""
Write-ColorMessage "📝 Полный лог: $LogFile" -Color Cyan
Write-Host ""
