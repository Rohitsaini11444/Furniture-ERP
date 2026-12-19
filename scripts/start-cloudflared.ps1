param(
    [int]$LocalPort = 8000,
    [string]$TunnelName = ""
)

$ErrorActionPreference = "Stop"

$cloudflaredCmd = Get-Command cloudflared -ErrorAction SilentlyContinue
if (-not $cloudflaredCmd) {
    Write-Host "[ERROR] 'cloudflared' is not installed or not in PATH." -ForegroundColor Red
    Write-Host "Install it on the office ERP server PC with:" -ForegroundColor Yellow
    Write-Host "  winget install --id Cloudflare.cloudflared" -ForegroundColor Cyan
    exit 1
}

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " Pinkcity ERP - Cloudflare Tunnel Launcher (Remote Units)" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "Forwarding HTTPS traffic -> http://127.0.0.1:$LocalPort" -ForegroundColor Gray

if ($TunnelName) {
    Write-Host "Starting named tunnel: $TunnelName" -ForegroundColor Green
    & cloudflared tunnel run $TunnelName
} else {
    Write-Host "Starting quick trycloudflare.com tunnel (temporary URL)..." -ForegroundColor Yellow
    Write-Host "NOTE: Make sure the generated *.trycloudflare.com host is allowed in Backend\.env ALLOWED_HOSTS & CSRF_TRUSTED_ORIGINS (or use ALLOWED_HOSTS=*)." -ForegroundColor Yellow
    & cloudflared tunnel --url "http://127.0.0.1:$LocalPort"
}
