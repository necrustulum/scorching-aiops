# test-windows.ps1
param(
    [switch]$Quick = $false,
    [switch]$Full = $false
)

Write-Host "🎯 AIOps Platform Windows Test Suite" -ForegroundColor Green

if (-not $Quick -and -not $Full) {
    Write-Host "Usage: .\test-windows.ps1 -Quick (fast validation) or -Full (complete test)" -ForegroundColor Yellow
    exit 1
}

# 1. Проверка WSL
Write-Host "`n1. Checking WSL2..." -ForegroundColor Cyan
$wsl = wsl --list --quiet
if (-not $wsl) {
    Write-Host "❌ WSL2 not found. Install with: wsl --install -d Ubuntu" -ForegroundColor Red
    exit 1
}
Write-Host "✅ WSL2 detected: $($wsl -join ', ')" -ForegroundColor Green

# 2. Проверка Docker
Write-Host "`n2. Checking Docker..." -ForegroundColor Cyan
try {
    $docker = docker --version
    Write-Host "✅ Docker: $docker" -ForegroundColor Green
} catch {
    Write-Host "❌ Docker not found. Install Docker Desktop" -ForegroundColor Red
    exit 1
}

# 3. Запуск тестов в WSL
Write-Host "`n3. Starting tests in WSL..." -ForegroundColor Cyan

$winPath = (Get-Location).Path
$drive = $winPath.Substring(0,1).ToLowerInvariant()
$rest  = $winPath.Substring(2).Replace('\','/')
$wslPwd = "/mnt/$drive$rest"

if ($Full) {
  Write-Host "🚀 Running FULL tests..." -ForegroundColor Yellow
  wsl.exe -d Ubuntu --cd "$wslPwd" -e bash -lc "./tests/full-test-suite.sh"
} else {
  Write-Host "🚀 Running QUICK tests..." -ForegroundColor Yellow
  wsl.exe -d Ubuntu --cd "$wslPwd" -e bash -lc "./tests/quick-validation.sh"
}

if ($LASTEXITCODE -eq 0) {
    Write-Host "`n🎉 ALL TESTS PASSED!" -ForegroundColor Green
} else {
    Write-Host "`n❌ SOME TESTS FAILED (exit code: $LASTEXITCODE)" -ForegroundColor Red
}