# AIOps Platform Installer for Windows (WSL2)
param(
    [string]$ClusterName = "aiops-platform",
    [string]$Domain = "aiops.local",
    [string]$Mode = "demo"
)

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
    }
}

$Config | ConvertTo-Json -Depth 10 | Out-File -FilePath "platform-config.json" -Encoding utf8
Write-Host "✅ Configuration saved to platform-config.json" -ForegroundColor Green

# Execute installation in WSL2
Write-Host "🔧 Starting installation in WSL2..." -ForegroundColor Yellow

# Convert Windows path to WSL path
$winPath = (Get-Location).Path
$drive = $winPath.Substring(0,1).ToLowerInvariant()
$rest  = $winPath.Substring(2).Replace('\','/')
$wslPwd = "/mnt/$drive$rest"

wsl bash -c "cd '$wslPwd'; chmod +x install.sh; ./install.sh"

if ($LASTEXITCODE -eq 0) {
    Write-Host "🎉 Installation complete! Check WSL2 terminal for access details." -ForegroundColor Green
} else {
    Write-Host "❌ Installation failed. Check WSL2 terminal for details." -ForegroundColor Red
    exit 1
}