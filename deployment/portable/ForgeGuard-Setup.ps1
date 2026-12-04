param([string]$DistroName = 'Ubuntu')
. (Join-Path $PSScriptRoot 'ForgeGuard.Common.ps1')
try {
    Test-FGPrerequisites -DistroName $DistroName
    Invoke-FGLauncher -Action setup -DistroName $DistroName
    Write-Output 'Setup and static certificate/SAN/Compose preflight completed. No containers were started.'
} catch {
    Write-Error (Protect-FGOutput $_.Exception.Message)
    exit 1
}
