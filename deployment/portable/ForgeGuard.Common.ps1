Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

function Assert-FGPrerequisiteFacts {
    param([Parameter(Mandatory = $true)][hashtable]$Facts)

    if (-not $Facts.Windows11) { throw 'ForgeGuard requires Windows 11.' }
    if (-not $Facts.DockerDesktop) { throw 'Docker Desktop was not found. Install and start Docker Desktop with the WSL 2 backend.' }
    if (-not $Facts.WslDistro) { throw 'The requested WSL distribution is unavailable or not integrated with Docker Desktop.' }
    if (-not $Facts.DockerEngine) { throw 'Docker Engine is unavailable in the selected WSL distribution.' }
    $versionMatch = [regex]::Match([string]$Facts.ComposeVersion, '\d+\.\d+(\.\d+)?')
    if (-not $versionMatch.Success) { throw 'Docker Compose v2.20 or later is required.' }
    try { $compose = [version]$versionMatch.Value } catch { throw 'Docker Compose v2.20 or later is required.' }
    if ($compose -lt [version]'2.20') { throw 'Docker Compose v2.20 or later is required.' }
}

function Test-FGPrerequisites {
    param([string]$DistroName = 'Ubuntu')

    $os = Get-CimInstance -ClassName Win32_OperatingSystem
    $desktopPath = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
    $wsl = Get-Command wsl.exe -ErrorAction SilentlyContinue
    $distroOkay = $false
    $engineOkay = $false
    $composeVersion = ''
    if ($null -ne $wsl) {
        & wsl.exe --distribution $DistroName --exec true 2>$null | Out-Null
        $distroOkay = ($LASTEXITCODE -eq 0)
        if ($distroOkay) {
            & wsl.exe --distribution $DistroName --exec docker info --format '{{.ServerVersion}}' 2>$null | Out-Null
            $engineOkay = ($LASTEXITCODE -eq 0)
            if ($engineOkay) {
                $composeVersion = (& wsl.exe --distribution $DistroName --exec docker compose version --short 2>$null | Select-Object -Last 1).Trim()
                $engineOkay = ($LASTEXITCODE -eq 0)
            }
        }
    }
    $facts = @{
        Windows11 = ($os.Caption -match 'Windows 11')
        DockerDesktop = (Test-Path -LiteralPath $desktopPath) -or ($null -ne (Get-Command docker.exe -ErrorAction SilentlyContinue))
        WslDistro = $distroOkay
        DockerEngine = $engineOkay
        ComposeVersion = $composeVersion
    }
    Assert-FGPrerequisiteFacts -Facts $facts
    Write-Output "Prerequisites ready: Windows 11, Docker Engine in WSL '$DistroName', Compose $composeVersion."
}

function Protect-FGOutput {
    param([AllowNull()][object]$Value)
    $text = [string]$Value
    $text = [regex]::Replace($text, '(?is)-----BEGIN [^-]*PRIVATE KEY-----.*?-----END [^-]*PRIVATE KEY-----', '[PRIVATE KEY REDACTED]')
    $text = [regex]::Replace($text, '(?i)(://[^:/\s]+:)[^@\s]+@', '$1[REDACTED]@')
    $text = [regex]::Replace($text, '(?i)(password|passwd|passphrase|token|secret|authorization|api[-_ ]?key|private[-_ ]key)(\s*[:=]\s*)[^\s,;]+', '$1$2[REDACTED]')
    return $text
}

function Invoke-FGLauncher {
    param(
        [Parameter(Mandatory = $true)][ValidateSet('setup', 'start', 'stop', 'status', 'logs', 'backup')][string]$Action,
        [string]$DistroName = 'Ubuntu',
        [scriptblock]$CommandRunner
    )

    $command = "cd ~/ForgeGuard/deployment/portable && ./forgeguard.sh $Action"
    if ($null -ne $CommandRunner) {
        $result = & $CommandRunner $DistroName $command
        $exitCode = 0
        if ($result -is [int]) { $exitCode = $result }
    } else {
        $output = & wsl.exe --distribution $DistroName --exec bash -lc $command 2>&1
        $exitCode = $LASTEXITCODE
        foreach ($line in $output) { Write-Output (Protect-FGOutput $line) }
    }
    if ($exitCode -ne 0) {
        throw "ForgeGuard '$Action' failed with exit code $exitCode. Review the safe diagnostic output above; existing persistent volumes were not removed."
    }
}

function Test-FGLocalService {
    param([Parameter(Mandatory = $true)][string]$Name, [Parameter(Mandatory = $true)][string]$Url)
    try {
        $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 5
        if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 400) {
            Write-Output "$Name is responding at $Url."
            return $true
        }
    } catch {
        Write-Output "$Name is not responding at $Url. Check service status and logs."
    }
    return $false
}

function Show-FGLocalUrls {
    # Compose publishes container port 8765 on host loopback port 8766.
    Write-Output 'Portable dashboard: http://127.0.0.1:8766'
    Write-Output 'Local Grafana:       http://127.0.0.1:3000'
    [void](Test-FGLocalService -Name 'Portable dashboard API' -Url 'http://127.0.0.1:8766/overview')
    [void](Test-FGLocalService -Name 'Grafana health API' -Url 'http://127.0.0.1:3000/api/health')
}
