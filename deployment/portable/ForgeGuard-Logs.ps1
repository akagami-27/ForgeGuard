param([string]$DistroName = 'Ubuntu')
. (Join-Path $PSScriptRoot 'ForgeGuard.Common.ps1')
try {
    Test-FGPrerequisites -DistroName $DistroName
    Invoke-FGLauncher -Action logs -DistroName $DistroName
} catch {
    Write-Error (Protect-FGOutput $_.Exception.Message)
    exit 1
}
