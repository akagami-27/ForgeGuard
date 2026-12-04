param([string]$DistroName = 'Ubuntu')
. (Join-Path $PSScriptRoot 'ForgeGuard.Common.ps1')

Write-Output 'ForgeGuard Windows operator menu'
Write-Output '1) Setup / preflight'
Write-Output '2) Start services'
Write-Output '3) Status and local URLs'
Write-Output '4) Recent logs (sensitive values redacted)'
Write-Output '5) Backup (pauses MQTT briefly)'
Write-Output '6) Stop services (keeps volumes)'
Write-Output 'Q) Quit'
$choice = Read-Host 'Choose an action'
$scriptName = switch ($choice.ToUpperInvariant()) {
    '1' { 'ForgeGuard-Setup.ps1' }
    '2' { 'ForgeGuard-Start.ps1' }
    '3' { 'ForgeGuard-Status.ps1' }
    '4' { 'ForgeGuard-Logs.ps1' }
    '5' { 'ForgeGuard-Backup.ps1' }
    '6' { 'ForgeGuard-Stop.ps1' }
    'Q' { return }
    default { Write-Error 'Choose 1 through 6 or Q.'; exit 2 }
}
& (Join-Path $PSScriptRoot $scriptName) -DistroName $DistroName
if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
