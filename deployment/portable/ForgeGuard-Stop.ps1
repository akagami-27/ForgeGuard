param([string]$DistroName = 'Ubuntu')
. (Join-Path $PSScriptRoot 'ForgeGuard.Common.ps1')
try {
    Test-FGPrerequisites -DistroName $DistroName
    Invoke-FGLauncher -Action stop -DistroName $DistroName
    Write-Output 'ForgeGuard services stopped gracefully. Docker volumes and database files were retained.'
} catch {
    Write-Error (Protect-FGOutput $_.Exception.Message)
    exit 1
}
