param([string]$DistroName = 'Ubuntu')
. (Join-Path $PSScriptRoot 'ForgeGuard.Common.ps1')
try {
    Test-FGPrerequisites -DistroName $DistroName
    Write-Warning 'Backup pauses MQTT ingestion briefly and includes sensitive configuration. The backup destination must be encrypted and outside the repository.'
    Invoke-FGLauncher -Action backup -DistroName $DistroName
} catch {
    Write-Error (Protect-FGOutput $_.Exception.Message)
    exit 1
}
