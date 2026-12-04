param([string]$DistroName = 'Ubuntu')
. (Join-Path $PSScriptRoot 'ForgeGuard.Common.ps1')
try {
    Test-FGPrerequisites -DistroName $DistroName
    Invoke-FGLauncher -Action start -DistroName $DistroName
    Show-FGLocalUrls
} catch {
    Write-Error (Protect-FGOutput $_.Exception.Message)
    Write-Output 'Startup did not complete. Inspect service status and logs; the script will not automatically stop or remove services.'
    exit 1
}
