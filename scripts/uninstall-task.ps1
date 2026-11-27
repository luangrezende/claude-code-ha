# Removes the Scheduled Task. The configuration in %LOCALAPPDATA%\claude-code-ha\ is left in place.
param([string]$TaskName = 'ClaudeCodeHA')
$ErrorActionPreference = 'Stop'
if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $TaskName
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Host "Task $TaskName removed."
} else {
  Write-Host "Task $TaskName not found."
}
