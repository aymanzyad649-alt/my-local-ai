# ============================================================
#  Run the local assistant (and its web UI)
# ============================================================
$ErrorActionPreference = "SilentlyContinue"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

$port = 5180
try {
  $cfg = Get-Content "$root\config.json" -Raw | ConvertFrom-Json
  if ($cfg.port) { $port = [int]$cfg.port }
} catch {}

$url = "http://127.0.0.1:$port"

# ---------- 1) already running? ----------
$appUp = $false
try {
  Invoke-WebRequest "$url/api/health" -TimeoutSec 2 -UseBasicParsing | Out-Null
  $appUp = $true
} catch {}

if ($appUp) {
  Write-Host ""
  Write-Host "  The assistant is already running - opening your browser..." -ForegroundColor Green
  Write-Host "  $url" -ForegroundColor Cyan
  Write-Host ""
  Start-Process $url
  Start-Sleep -Seconds 3
  exit 0
}

# ---------- 2) make sure Ollama is up ----------
$up = $false
try { Invoke-WebRequest "http://127.0.0.1:11434/api/version" -TimeoutSec 2 -UseBasicParsing | Out-Null; $up = $true } catch {}
if (-not $up) {
  $exe = "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe"
  if (-not (Test-Path $exe)) { $exe = (Get-Command ollama -ErrorAction SilentlyContinue).Source }
  Write-Host "Starting Ollama..." -ForegroundColor Cyan
  if ($exe) { Start-Process -FilePath $exe -ArgumentList "serve" -WindowStyle Hidden }
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 500
    try { Invoke-WebRequest "http://127.0.0.1:11434/api/version" -TimeoutSec 2 -UseBasicParsing | Out-Null; $up = $true; break } catch {}
  }
}

if (-not $up) {
  Write-Host ""
  Write-Host "  [!] Ollama is not running." -ForegroundColor Yellow
  Write-Host "      Open the Ollama app from the Start menu, then try again." -ForegroundColor Yellow
  Write-Host ""
  exit 1
}

# ---------- 3) node installed? ----------
$nodeOk = $false
try { node --version | Out-Null; $nodeOk = $true } catch {}
if (-not $nodeOk) {
  Write-Host ""
  Write-Host "  [!] Node.js is not installed. Get it from https://nodejs.org" -ForegroundColor Yellow
  Write-Host ""
  exit 1
}

Write-Host ""
Write-Host "  Starting your assistant..." -ForegroundColor Green
Write-Host ""

node src/server.mjs

if ($LASTEXITCODE -ne 0) {
  Write-Host ""
  Write-Host "  [!] Something went wrong - see the message above." -ForegroundColor Yellow
  Write-Host ""
  exit 1
}
