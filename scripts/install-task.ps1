# Installs the collector on this machine: writes the configuration to %LOCALAPPDATA%\claude-code-ha\
# and registers a Scheduled Task (background, no window, starts at boot, no stored password, restarts on failure).
# Running it again updates the configuration and the task. Needs an elevated PowerShell and Node.js 20+.
#
# Example:
#   .\scripts\install-task.ps1 -HaUrl 'http://homeassistant.local:8123' -WebhookId '<webhook-id>' -Label 'main'
param(
  [Parameter(Mandatory = $true)][string]$HaUrl,
  [Parameter(Mandatory = $true)][string]$WebhookId,
  # Short name of this machine; shown on the screen when more than one machine reports.
  [string]$Label = $env:COMPUTERNAME,
  [string]$TaskName = 'ClaudeCodeHA'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$data = Join-Path $env:LOCALAPPDATA 'claude-code-ha'

$cmdNode = Get-Command node -ErrorAction SilentlyContinue
if (-not $cmdNode) { throw 'Node.js not found. Install Node.js 20 or newer (https://nodejs.org) and run again.' }
$node = $cmdNode.Source

New-Item -ItemType Directory -Force -Path $data | Out-Null
$config = [ordered]@{ haUrl = $HaUrl.TrimEnd('/'); webhookId = $WebhookId.Trim(); label = $Label }
[IO.File]::WriteAllText((Join-Path $data 'config.json'), ($config | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))

# One cycle before registering: shows right away if Home Assistant does not answer.
Push-Location $root
try { & $node src\collector.mjs --once; $ok = ($LASTEXITCODE -eq 0) } finally { Pop-Location }
if (-not $ok) { Write-Warning "The test send failed; see $data\collector.log. The task will be registered anyway." }

$action = New-ScheduledTaskAction -Execute $node -Argument 'src\collector.mjs' -WorkingDirectory $root
# At boot and, as a supervisor, every 5 min (IgnoreNew: if it is already running, no second copy starts).
# The Scheduler's RestartCount does not cover a process that dies after it started.
$repeat = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)
$triggers = @((New-ScheduledTaskTrigger -AtStartup), $repeat)
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType S4U -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew

if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $TaskName
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
}
Register-ScheduledTask -TaskName $TaskName -Description 'Sends Claude Code activity to Home Assistant' `
  -Action $action -Trigger $triggers -Principal $principal -Settings $settings | Out-Null
Start-ScheduledTask -TaskName $TaskName
Start-Sleep -Seconds 5
Get-ScheduledTask -TaskName $TaskName | Select-Object TaskName, State
Write-Host "Machine: $Label | Home Assistant: $($config.haUrl)"
