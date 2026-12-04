Describe 'ForgeGuard Windows operator helpers' {
    . (Join-Path $PSScriptRoot '..\ForgeGuard.Common.ps1')

    It 'rejects missing Windows and Docker prerequisites' {
        $facts = @{ Windows11 = $false; DockerDesktop = $true; WslDistro = $true; DockerEngine = $true; ComposeVersion = '2.30.0' }
        $message = ''
        try { Assert-FGPrerequisiteFacts -Facts $facts } catch { $message = $_.Exception.Message }
        $message | Should Match 'Windows 11'
    }

    It 'rejects missing Docker Desktop, WSL integration, and old Compose' {
        $facts = @{ Windows11 = $true; DockerDesktop = $false; WslDistro = $true; DockerEngine = $true; ComposeVersion = '2.30.0' }
        $message = ''
        try { Assert-FGPrerequisiteFacts -Facts $facts } catch { $message = $_.Exception.Message }
        $message | Should Match 'Docker Desktop'
        $facts.DockerDesktop = $true; $facts.WslDistro = $false
        $message = ''
        try { Assert-FGPrerequisiteFacts -Facts $facts } catch { $message = $_.Exception.Message }
        $message | Should Match 'WSL distribution'
        $facts.WslDistro = $true; $facts.ComposeVersion = '2.19.9'
        $message = ''
        try { Assert-FGPrerequisiteFacts -Facts $facts } catch { $message = $_.Exception.Message }
        $message | Should Match 'Compose v2.20'
    }

    It 'reports a startup failure without hiding the error code' {
        $runner = { param($distro, $command) return 17 }.GetNewClosure()
        $message = ''
        try { Invoke-FGLauncher -Action start -DistroName 'Ubuntu' -CommandRunner $runner } catch { $message = $_.Exception.Message }
        $message | Should Match 'exit code 17'
    }

    It 'propagates a broker certificate SAN preflight failure' {
        $runner = { param($distro, $command) throw 'Broker certificate SAN does not match the configured endpoint.' }.GetNewClosure()
        $message = ''
        try { Invoke-FGLauncher -Action start -DistroName 'Ubuntu' -CommandRunner $runner } catch { $message = $_.Exception.Message }
        $message | Should Match 'certificate SAN does not match'
    }

    It 'requests graceful stop and never requests volume deletion' {
        $capture = @{ Command = '' }
        $runner = { param($distro, $command) $capture.Command = $command; return 0 }.GetNewClosure()
        Invoke-FGLauncher -Action stop -DistroName 'Ubuntu' -CommandRunner $runner
        $capture.Command | Should Match 'forgeguard\.sh stop'
        $capture.Command | Should Not Match 'down|rm|volume'
    }

    It 'redacts passwords and private key blocks from displayed diagnostics' {
        $safe = Protect-FGOutput 'password=example-value'
        $safe | Should Not Match 'example-value'
        $safe | Should Match '\[REDACTED\]'
        $url = Protect-FGOutput 'mysql://operator:do-not-display@database.internal'
        $url | Should Not Match 'do-not-display'
        $key = Protect-FGOutput "-----BEGIN RSA PRIVATE KEY-----`nnever-show`n-----END RSA PRIVATE KEY-----"
        $key | Should Not Match 'never-show'
        $key | Should Match 'PRIVATE KEY REDACTED'
    }
}
