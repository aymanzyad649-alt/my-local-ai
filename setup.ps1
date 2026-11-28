# ============================================================
#  Local AI setup (run once)
#  Installs Ollama, downloads models, installs libs, indexes docs
# ============================================================
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

function Say($msg, $color = "Cyan") { Write-Host $msg -ForegroundColor $color }
function Ok($msg) { Write-Host "  [ok] $msg" -ForegroundColor Green }
function Warn($msg) { Write-Host "  [!]  $msg" -ForegroundColor Yellow }

Write-Host ""
Write-Host "  ==============================================" -ForegroundColor DarkCyan
Write-Host "    Your own local AI  -  setup" -ForegroundColor Cyan
Write-Host "  ==============================================" -ForegroundColor DarkCyan
Write-Host ""

# ---------- 1) Node ----------
try { $nodeV = (node --version) } catch { throw "Node.js is missing. Install it from https://nodejs.org" }
Ok "Node $nodeV"

# ---------- 2) Ollama ----------
$ollamaExe = "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe"
if (-not (Test-Path $ollamaExe)) {
  if (Get-Command ollama -ErrorAction SilentlyContinue) {
    $ollamaExe = (Get-Command ollama).Source
    Ok "Ollama found: $ollamaExe"
  } else {
    $setup = "$env:TEMP\OllamaSetup.exe"
    if (-not (Test-Path $setup)) {
      Say "Downloading Ollama (~1.7 GB, one time)..."
      curl.exe -L --retry 3 -o $setup "https://ollama.com/download/OllamaSetup.exe"
    } else {
      Say "Installer already downloaded, installing..."
    }
    Say "Installing Ollama silently (this can take a few minutes)..."
    Start-Process -FilePath $setup -ArgumentList "/VERYSILENT","/NORESTART","/SUPPRESSMSGBOXES" | Out-Null
    for ($i = 0; $i -lt 120; $i++) {
      Start-Sleep -Seconds 3
      if (Test-Path $ollamaExe) { break }
    }
    if (-not (Test-Path $ollamaExe)) { throw "Ollama install failed. Install manually from https://ollama.com/download" }
    Ok "Ollama installed"
  }
} else {
  Ok "Ollama is installed"
}

# ---------- 3) Start the Ollama server ----------
$up = $false
try { Invoke-WebRequest "http://127.0.0.1:11434/api/version" -TimeoutSec 3 -UseBasicParsing | Out-Null; $up = $true } catch {}
if (-not $up) {
  Say "Starting Ollama server..."
  Start-Process -FilePath $ollamaExe -ArgumentList "serve" -WindowStyle Hidden
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 500
    try { Invoke-WebRequest "http://127.0.0.1:11434/api/version" -TimeoutSec 2 -UseBasicParsing | Out-Null; $up = $true; break } catch {}
  }
}
if ($up) { Ok "Ollama server is up on :11434" } else { Warn "Ollama server not responding - run: ollama serve" }

# ---------- 4) Models ----------
function Ensure-Model($name) {
  $list = (& $ollamaExe list) 2>$null | Out-String
  $base = $name.Split(':')[0]
  if ($list -match [regex]::Escape($base)) { Ok "Model $name already present"; return }
  Say "Pulling $name (depends on your connection speed)..."
  & $ollamaExe pull $name
  if ($LASTEXITCODE -eq 0) { Ok "Model $name ready" } else { Warn "Failed to pull $name" }
}

Ensure-Model "bge-m3"
Ensure-Model "qwen2.5:3b"

# ---------- 5) Node libraries ----------
Say "Installing PDF/Word readers..."
npm.cmd install --no-fund --no-audit
Ok "Libraries ready"

# ---------- 6) Index your files ----------
$files = Get-ChildItem -Path "$root\docs" -File -Recurse -ErrorAction SilentlyContinue
if ($files) {
  Say "Indexing your files..."
  node src/index-docs.mjs
} else {
  Warn "docs folder is empty - put your files there, then run: npm.cmd run index"
}

Write-Host ""
Write-Host "  ==============================================" -ForegroundColor DarkCyan
Write-Host "    Done. Start it with:  start.cmd" -ForegroundColor Green
Write-Host "  ==============================================" -ForegroundColor DarkCyan
Write-Host ""
