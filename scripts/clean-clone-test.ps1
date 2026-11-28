# Clean-clone Docker gate test (PLAN.md section 16).
# Clones the repo into a temp folder, removes any .env, runs `docker compose up --build`,
# checks that http://localhost:3000 serves the kiosk (not a default page), then tears down.
#
# Usage:  powershell -File scripts/clean-clone-test.ps1 [-Source <path-or-url>]
# Note: it tests COMMITTED files only (git clone), so commit before running.
param(
  [string]$Source = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path,
  [int]$Port = 3000,
  [int]$TimeoutSec = 240
)

$ErrorActionPreference = "Stop"
$ok = $false
$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("aiva-clean-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
Write-Host "Cloning $Source -> $tmp"
git clone --quiet $Source $tmp
Remove-Item (Join-Path $tmp ".env") -ErrorAction SilentlyContinue

Push-Location $tmp
try {
  docker compose up --build -d
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  while ((Get-Date) -lt $deadline) {
    try {
      $r = Invoke-WebRequest -Uri "http://localhost:$Port/" -UseBasicParsing -TimeoutSec 5
      if ($r.StatusCode -eq 200 -and $r.Content -match "Flowstate AIVA") { $ok = $true; break }
    } catch { }
    Start-Sleep -Seconds 3
  }
  if ($ok) { Write-Host "PASS: kiosk served on http://localhost:$Port with no .env" -ForegroundColor Green }
  else { Write-Host "FAIL: kiosk not served within $TimeoutSec s" -ForegroundColor Red; docker compose logs --tail 50 }
}
finally {
  docker compose down -v 2>$null
  Pop-Location
  Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}
if (-not $ok) { exit 1 }
