# =====================================================================
# POS & Billing System - Multi-Process Local Runner
# Starts Backend API (:5000), OpenWA Gateway (:2785/:2886), and POSUI (:3000)
# Usage: .\run-all.ps1            (runs pre-flight checks first)
#        .\run-all.ps1 -SkipChecks
# =====================================================================
param([switch]$SkipChecks)

$root = $PSScriptRoot

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  Starting POS & Billing System (Backend + OpenWA + POSUI)" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

if (-not $SkipChecks) {
    Write-Host "`n[Pre-flight] Checking environment..." -ForegroundColor Cyan
    $problems = @()

    foreach ($port in 5000, 3000, 2785, 2886) {
        $listener = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($listener) {
            $proc = Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue
            $problems += "Port $port is already in use by $($proc.ProcessName) (PID $($listener.OwningProcess))."
        }
    }

    $pg = Test-NetConnection -ComputerName localhost -Port 5432 -WarningAction SilentlyContinue
    if (-not $pg.TcpTestSucceeded) {
        $problems += "PostgreSQL is not reachable on localhost:5432. Start the PostgreSQL service first."
    }

    foreach ($dir in "OpenWA\node_modules", "POSUI\node_modules") {
        if (-not (Test-Path (Join-Path $root $dir))) {
            $problems += "$dir is missing. Run 'npm install' in $(Split-Path $dir -Parent)."
        }
    }

    $authDir = Join-Path $root "OpenWA\auth_info_baileys"
    if (-not (Test-Path $authDir)) {
        New-Item -ItemType Directory -Path $authDir | Out-Null
        Write-Host "  Created OpenWA\auth_info_baileys (WhatsApp will need pairing)." -ForegroundColor Yellow
    }

    if ($problems.Count -gt 0) {
        $problems | ForEach-Object { Write-Host "  [X] $_" -ForegroundColor Red }
        Write-Host "`nFix the issues above, or re-run with -SkipChecks to start anyway." -ForegroundColor Red
        exit 1
    }
    Write-Host "  [OK] Ports free, PostgreSQL reachable, dependencies installed." -ForegroundColor Green
}

# Load optional local dev defaults into process env (never committed into appsettings)
if (-not $env:Jwt__Key) {
    $bytes = New-Object byte[] 36
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $env:Jwt__Key = [Convert]::ToBase64String($bytes)
}
if (-not $env:OpenWA__ApiKey) {
    $env:OpenWA__ApiKey = if ($env:OPENWA_API_KEY) { $env:OPENWA_API_KEY } else { 'dailymart_openwa_secret_token_2026' }
}
if (-not $env:OPENWA_API_KEY) {
    $env:OPENWA_API_KEY = $env:OpenWA__ApiKey
}

# 1. Start .NET Core Backend REST API in background job
Write-Host "`n[1/3] Launching .NET Core Backend REST API (Port 5000)..." -ForegroundColor Magenta
$backendJob = Start-Job -ArgumentList $root, $env:Jwt__Key, $env:OpenWA__ApiKey -ScriptBlock {
    param($root, $jwtKey, $waKey)
    $env:Jwt__Key = $jwtKey
    $env:OpenWA__ApiKey = $waKey
    Set-Location (Join-Path $root "Backend")
    dotnet run
}

Start-Sleep -Seconds 1

# 2. Start OpenWA Gateway in background job
Write-Host "`n[2/3] Launching OpenWA WhatsApp Gateway (Ports 2785 / 2886)..." -ForegroundColor Yellow
$openWaJob = Start-Job -ArgumentList $root, $env:OPENWA_API_KEY -ScriptBlock {
    param($root, $waKey)
    $env:OPENWA_API_KEY = $waKey
    Set-Location (Join-Path $root "OpenWA")
    node src\main.js
}

Start-Sleep -Seconds 2

# 3. Start POSUI React App
Write-Host "`n[3/3] Launching POSUI Frontend (Port 3000)..." -ForegroundColor Green
Set-Location (Join-Path $root "POSUI")
npm run dev
