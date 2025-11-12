param(
  [ValidateSet("demo","prod")][string]$Mode = "demo",
  [string]$Domain = "aiops.local",
  [string]$RepoURL = "https://github.com/YOUR_ORG/refact",
  [string]$AdminEmail = "admin@aiops.local"
)

# Очищаем отступы в параметрах
$RepoURL = $RepoURL.Trim()
$Domain = $Domain.Trim()

$ErrorActionPreference = "Stop"
$InformationPreference = "Continue"

# =========================
# Вспомогательные функции
# =========================
function Write-Section([string]$msg) {
    Write-Host "`n=== $msg ===" -ForegroundColor Cyan
}

function Require-Cmd([string]$name) {
  if (-not (Get-Command $name -ErrorAction SilentlyContinue)) {
    Write-Host "[ОШИБКА] Требуемая команда '$name' не найдена в PATH" -ForegroundColor Red
    throw "Отсутствует зависимость: $name"
  }
}

function Test-CRD([string]$Name) {
    kubectl get crd $Name 2>$null | Out-Null
    return $LASTEXITCODE -eq 0
}

function Wait-For-Deployment([string]$ns, [string]$name, [int]$timeoutSec = 300) {
    Write-Host "Ожидание $ns/$name..." -ForegroundColor Gray
    kubectl rollout status -n $ns deploy/$name --timeout=${timeoutSec}s
}

function Wait-For-CRD([string]$crdName, [int]$timeoutSec = 120) {
    Write-Host "Ожидание CRD $crdName..." -ForegroundColor Gray
    $elapsed = 0
    while (-not (Test-CRD $crdName) -and $elapsed -lt $timeoutSec) {
        Start-Sleep 5; $elapsed += 5
    }
    if (-not (Test-CRD $crdName)) {
        throw "CRD $crdName не готов через $timeoutSec секунд"
    }
}

# =========================
# 0) Предварительные проверки
# =========================
Write-Section "Предварительные системные проверки"

Require-Cmd "kubectl"
Require-Cmd "docker"
if ($Mode -eq "demo") {
  Require-Cmd "kind"
}

# Проверка памяти (минимум 8 ГБ)
$totalMemory = [math]::Round((Get-CimInstance -ClassName Win32_ComputerSystem).TotalPhysicalMemory / 1GB)
Write-Host "Системная память: ${totalMemory}ГБ" -ForegroundColor Gray
if ($totalMemory -lt 8) {
    Write-Warning "Система имеет менее 8 ГБ ОЗУ. Производительность может быть снижена."
}

# =========================
# 1) Создание кластера kind при необходимости
# =========================
if ($Mode -eq "demo") {
  $ctx = kubectl config current-context 2>$null
  if ($ctx -ne "kind-aiops-platform") {
    Write-Section "Создание кластера kind"
    kind create cluster --name aiops-platform --wait 120s
  }
}

# =========================
# 2) Создание пространств имен платформы
# =========================
Write-Section "Создание пространств имен"

@(
  "platform-clickhouse","platform-observability","platform-neo4j",
  "platform-tetragon","platform-aiops-correlator","platform-remediation-controller",
  "platform-agent-server","platform-webui-backend","platform-webui-frontend",
  "argo-rollouts","cert-manager","ingress-nginx"
) | ForEach-Object {
  kubectl create namespace $_ --dry-run=client -o yaml | kubectl apply -f -
}

# =========================
# 3) Установка Argo CD
# =========================
Write-Section "Установка Argo CD"
kubectl create namespace argocd --dry-run=client -o yaml | kubectl apply -f -
kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml

Wait-For-Deployment -ns argocd -name argocd-server
Wait-For-Deployment -ns argocd -name argocd-application-controller
Wait-For-Deployment -ns argocd -name argocd-applicationset-controller

# =========================
# 4) Установка NGINX Ingress Controller (только для prod)
# =========================
if ($Mode -eq "prod") {
  Write-Section "Установка NGINX Ingress Controller"
  kubectl apply -f https://raw.githubusercontent.com/kubernetes/ingress-nginx/controller-v1.10.0/deploy/static/provider/cloud/deploy.yaml
  Wait-For-Deployment -ns ingress-nginx -name ingress-nginx-controller

  # Установка cert-manager
  Write-Section "Установка cert-manager"
  kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.13.0/cert-manager.yaml

  Wait-For-Deployment -ns cert-manager -name cert-manager
  Wait-For-Deployment -ns cert-manager -name cert-manager-webhook

  # Создание ClusterIssuer
  kubectl apply -f - <<EOF
apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata:
  name: letsencrypt-prod
spec:
  acme:
    server: https://acme-v02.api.letsencrypt.org/directory
    email: $AdminEmail
    privateKeySecretRef:
      name: letsencrypt-prod
    solvers:
    - http01:
        ingress:
          class: nginx
EOF
}

# =========================
# 5) Проверка и установка CRD
# =========================
Write-Section "Проверка CRD"

$requiredCRDs = @(
    "rollouts.argoproj.io",
    "applications.argoproj.io",
    "applicationsets.argoproj.io"
)

foreach ($crd in $requiredCRDs) {
    if (-not (Test-CRD $crd)) {
        Write-Host "CRD $crd не найден, установка Argo Rollouts..." -ForegroundColor Yellow
        kubectl apply -n argo-rollouts -f https://github.com/argoproj/argo-rollouts/releases/latest/download/install.yaml
        Wait-For-CRD $crd
        break
    }
}

# Tetragon CRD
if (-not (Test-CRD "tracingpolicies.cilium.io")) {
    Write-Host "CRD TracingPolicy не найден, Tetragon может быть не полностью установлен" -ForegroundColor Yellow
}

# ServiceMonitor CRD (для Prometheus)
if (-not (Test-CRD "servicemonitors.monitoring.coreos.com")) {
    Write-Host "CRD ServiceMonitor не найден, Prometheus Operator должен быть установлен" -ForegroundColor Yellow
}

# =========================
# 6) Применение bootstrap ApplicationSet
# =========================
Write-Section "Применение bootstrap"

# Замена URL репозитория и применение
(Get-Content apps/bootstrap/applicationset.yaml) -replace 'REPO_URL_PLACEHOLDER', $RepoURL | kubectl apply -f -

# Применение политик сети и RBAC
kubectl apply -f apps/bootstrap/network-policies.yaml
kubectl apply -f apps/bootstrap/rbac.yaml

# =========================
# 7) Ожидание готовности всех приложений
# =========================
Write-Section "Ожидание готовности платформы"
$timeout = 600
$elapsed = 0
do {
    Start-Sleep 10; $elapsed += 10
    $apps = kubectl get app -n argocd -o json 2>$null | ConvertFrom-Json
    if (-not $apps.items) { continue }
    $synced = ($apps.items.status.sync.status | Where-Object { $_ -eq "Synced" }).Count
    $healthy = ($apps.items.status.health.status | Where-Object { $_ -eq "Healthy" }).Count
    $total = $apps.items.Count
    Write-Host "Прогресс: ${synced}/${total} синхронизировано, ${healthy}/${total} работоспособно ($elapsed с)" -ForegroundColor Gray
    if (($synced -eq $total) -and ($healthy -eq $total)) { break }
} while ($elapsed -lt $timeout)

if ($elapsed -ge $timeout) {
    Write-Error "Тайм-аут ожидания готовности приложений"
    kubectl get app -n argocd
    exit 1
}

# =========================
# 8) Создание Ingress для prod
# =========================
if ($Mode -eq "prod") {
    Write-Section "Создание Ingress с TLS"

    # Patch сервиса Grafana для Ingress
    kubectl patch svc grafana -n platform-observability -p '{"spec":{"type":"ClusterIP"}}'

    kubectl apply -f - <<EOF
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: platform-ingress-tls
  namespace: platform-observability
  annotations:
    cert-manager.io/cluster-issuer: "letsencrypt-prod"
    nginx.ingress.kubernetes.io/rewrite-target: /
spec:
  tls:
  - hosts:
    - grafana.$Domain
    - neo4j.$Domain
    secretName: platform-tls
  rules:
  - host: grafana.$Domain
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: grafana
            port:
              number: 3000
  - host: neo4j.$Domain
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: neo4j
            port:
              number: 7474
EOF
}

# =========================
# 9) Финальный статус
# =========================
Write-Section "Платформа готова!"

Write-Host "✅ Все приложения синхронизированы и работоспособны" -ForegroundColor Green
Write-Host ""
Write-Host "Доступ к вашей платформе:" -ForegroundColor Yellow

if ($Mode -eq "demo") {
    Write-Host "Grafana:    kubectl port-forward -n platform-observability svc/grafana 3000:3000"
    Write-Host "Neo4j:      kubectl port-forward -n platform-neo4j svc/neo4j 7474:7474"
    Write-Host "Argo CD:    kubectl port-forward -n argocd svc/argocd-server 8080:443"
    Write-Host "Prometheus: kubectl port-forward -n platform-observability svc/prometheus 9090:9090"
    Write-Host ""
    Write-Host "Учетные данные:"
    Write-Host "  Grafana:  admin/admin (ИЗМЕНИТЕ!)"
    Write-Host "  Argo CD:  admin / $(kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath="{.data.password}" | base64 -d)"
} else {
    Write-Host "Grafana:    https://grafana.$Domain"
    Write-Host "Neo4j:      https://neo4j.$Domain"
    Write-Host "Argo CD:    https://argocd.$Domain (если вы его раскрываете)"
    Write-Host ""
    Write-Host "TLS сертификаты будут готовы примерно через 2 минуты. Проверьте: kubectl get cert -A"
}

Write-Host ""
Write-Host "Следующие шаги:" -ForegroundColor Green
Write-Host "1. Соберите и отправьте образ коррелятора:"
Write-Host "   docker build -t ghcr.io/YOUR_ORG/aiops-correlator:dev services/aiops-correlator/"
Write-Host "   docker push ghcr.io/YOUR_ORG/aiops-correlator:dev"
Write-Host ""
Write-Host "2. Соберите и отправьте контроллер ремедиации:"
Write-Host "   docker build -t ghcr.io/YOUR_ORG/remediation-controller:dev services/remediation-controller/"
Write-Host "   docker push ghcr.io/YOUR_ORG/remediation-controller:dev"
Write-Host ""
Write-Host "3. Замените 'ghcr.io/placeholder/*' в файлах развертывания на ваш реестр"
Write-Host ""
Write-Host "4. Для production: Используйте SealedSecrets вместо обычных секретов"
Write-Host "   kubectl apply -f https://github.com/bitnami-labs/sealed-secrets/releases/download/v0.24.0/controller.yaml "
