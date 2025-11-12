# AIOps Platform Installer for Windows (WSL2)
param(
    [string]$ClusterName = "aiops-platform",
    [string]$Domain = "aiops.local", 
    [string]$Mode = "demo",
    [switch]$Help,
    [switch]$Health,
    [switch]$Cleanup
)

if ($Help) {
    Write-Host "AIOps Platform Installer for Windows" -ForegroundColor Green
    Write-Host "Usage: .\install.ps1 [OPTIONS]"
    Write-Host ""
    Write-Host "Options:"
    Write-Host "  -ClusterName    Cluster name (default: aiops-platform)"
    Write-Host "  -Domain         Domain for services (default: aiops.local)" 
    Write-Host "  -Mode           Installation mode: demo/prod (default: demo)"
    Write-Host "  -Help           Show this help message"
    Write-Host "  -Health         Run health checks only"
    Write-Host "  -Cleanup        Clean up temporary files"
    Write-Host ""
    Write-Host "This script will:"
    Write-Host "1. Check prerequisites (WSL2, Docker)"
    Write-Host "2. Generate configuration"
    Write-Host "3. Execute installation in WSL2"
    exit 0
}

Write-Host "🚀 AIOps Platform Installer (Windows/WSL2)" -ForegroundColor Green

# Check WSL2
$wsl = wsl -l -q
if (-not $wsl) {
    Write-Host "❌ WSL2 is required. Please install WSL2 first." -ForegroundColor Red
    exit 1
}

# Check Docker
try {
    $null = docker --version
} catch {
    Write-Host "❌ Docker Desktop is required. Please install Docker Desktop first." -ForegroundColor Red
    exit 1
}

Write-Host "✅ Prerequisites check passed" -ForegroundColor Green

# Generate configuration
$Config = @{
    cluster = @{
        name = $ClusterName
        domain = $Domain
        mode = $Mode
    }
    auth = @{
        admin_user = "admin"
        admin_email = "admin@$Domain"
        grafana_password = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((1..12 | % {[char](65..90+97..122+48..57 | Get-Random)} -join '')))
        argocd_password = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((1..12 | % {[char](65..90+97..122+48..57 | Get-Random)} -join '')))
        neo4j_password = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((1..12 | % {[char](65..90+97..122+48..57 | Get-Random)} -join '')))
    }
    features = @{
        ebpf_tracing = $true
        autonomous_remediation = $true
        rca_correlation = $true
        agent_integration = $true
        mcp_servers = $true
    }
    metrics = @{
        mttr_target = 15
        rca_accuracy_target = 85
        autonomy_target = 70
        noise_reduction_target = 50
    }
}

$Config | ConvertTo-Json -Depth 10 | Out-File -FilePath "platform-config.json" -Encoding utf8
Write-Host "✅ Configuration saved to platform-config.json" -ForegroundColor Green

if ($Health) {
    Write-Host "🔍 Running health checks in WSL2..." -ForegroundColor Yellow
    wsl bash -c "cd /mnt/$(pwd -replace '^(.):','/$1' -replace '\\','/'); ./hack/install.sh --health"
    exit
}

if ($Cleanup) {
    Write-Host "🧹 Cleaning up in WSL2..." -ForegroundColor Yellow  
    wsl bash -c "cd /mnt/$(pwd -replace '^(.):','/$1' -replace '\\','/'); ./hack/install.sh --cleanup"
    exit
}

# Execute installation in WSL2
Write-Host "🚀 Starting installation in WSL2..." -ForegroundColor Yellow
wsl bash -c "cd /mnt/$(pwd -replace '^(.):','/$1' -replace '\\','/'); ./hack/install.sh"

Write-Host "✅ Installation complete! Check WSL2 terminal for access details." -ForegroundColor Green