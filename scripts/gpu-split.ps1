<#
Runs the talking face (Ditto) and the voice agent on the rented GPU machine while the web app and database stay on this computer.

  .\scripts\gpu-split.ps1 on  -Node 164.52.192.173     # before a demo: the machine's agent answers this computer's kiosk
  .\scripts\gpu-split.ps1 off                           # back to the agent on this computer (no GPU needed)

How it works: a reverse SSH tunnel makes this computer's app (port 3000) reachable from the machine's Docker network at 172.17.0.1:3300, the machine's agent
is told to use that as ENGINE_URL (its docker-compose.override.yml), and this computer's app is told to ask LiveKit for the agent named aiva-gpu.
Needs: the SSH key (-Key), the GPU machine started and its containers built (see docs/promo/ditto-cloud/LIVE-DEPLOY.md), Docker running here.
It never prints .env. The tunnel's process id is kept in data/gpu-tunnel.pid.
#>
param(
  [Parameter(Mandatory = $true, Position = 0)][ValidateSet("on", "off")][string]$Mode,
  [string]$Node = "164.52.192.173",
  [string]$Key = "$HOME\.ssh\aiva_e2e",
  [string]$AgentName = "aiva-gpu"
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$pidFile = Join-Path $root "data\gpu-tunnel.pid"
$override = Join-Path $root "data\config.override.json"
$ours = "{`n  `"modules`": {`n    `"avatar.video`": {`n      `"enabled`": true`n    }`n  }`n}`n"
$sshOpts = @("-i", $Key, "-o", "BatchMode=yes", "-o", "ConnectTimeout=15")

function Stop-Tunnel {
  if (Test-Path $pidFile) {
    $p = [int](Get-Content $pidFile)
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$p" -ErrorAction SilentlyContinue
    if ($proc -and $proc.Name -eq "ssh.exe" -and $proc.CommandLine -match "3300") { Stop-Process -Id $p -Force; Write-Host "tunnel stopped" }
    Remove-Item $pidFile -Force
  }
}

if ($Mode -eq "on") {
  Stop-Tunnel
  $args2 = $sshOpts + @("-N", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4", "-o", "ExitOnForwardFailure=yes", "-R", "172.17.0.1:3300:localhost:3000", "root@$Node")
  $t = Start-Process ssh -ArgumentList $args2 -WindowStyle Hidden -PassThru
  Set-Content $pidFile $t.Id
  Start-Sleep 3
  if ($t.HasExited) { throw "the tunnel did not start (is the GPU machine on, and is the key right?)" }
  Write-Host "tunnel up (process $($t.Id))"
  # the machine: its agent uses this computer's app; its own app stays stopped
  $remote = "cd /root/aiva && docker compose --profile voice --profile ditto up -d --no-deps agent ditto && docker compose stop app"
  & ssh @sshOpts "root@$Node" $remote
  # this computer: photoreal face on, the app asks for the GPU agent, the local agent is stopped
  if (-not (Test-Path $override)) { Set-Content $override $ours -NoNewline }
  $env:LIVEKIT_AGENT_NAME = $AgentName
  docker compose --profile voice up -d --no-deps app
  docker compose stop agent
  Write-Host "ready: open http://localhost:3000 (the machine's Ditto needs about a minute to load after it starts)"
} else {
  Stop-Tunnel
  if ((Test-Path $override) -and ((Get-Content $override -Raw) -replace "\s", "") -eq ($ours -replace "\s", "")) { Remove-Item $override -Force }
  Remove-Item Env:LIVEKIT_AGENT_NAME -ErrorAction SilentlyContinue
  docker compose --profile voice up -d app agent
  Write-Host "back to the agent on this computer"
}
