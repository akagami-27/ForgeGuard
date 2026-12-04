param(
    [Parameter(Mandatory = $true)]
    [string]$BrokerAddress
)

$ErrorActionPreference = 'Stop'
$failed = $false

Write-Output 'ForgeGuard read-only Windows MQTT exposure check (no policy changes).'
$addresses = @()
try {
    $addresses = [System.Net.Dns]::GetHostAddresses($BrokerAddress) |
        Where-Object { $_.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork } |
        ForEach-Object { $_.IPAddressToString }
} catch {
    Write-Output "FAIL: Could not resolve broker endpoint '$BrokerAddress'."
    $failed = $true
}

if ($addresses.Count -eq 0) {
    Write-Output 'FAIL: Broker endpoint did not resolve to an IPv4 address.'
    $failed = $true
} else {
    Write-Output "Broker endpoint resolves to: $($addresses -join ', ')"
}

$profiles = Get-NetConnectionProfile -ErrorAction SilentlyContinue
$activePrivate = @($profiles | Where-Object { $_.NetworkCategory -eq 'Private' })
if ($activePrivate.Count -eq 0) {
    Write-Output 'FAIL: No active Windows network profile is Private.'
    $failed = $true
} else {
    Write-Output "PASS: Private profile(s): $(($activePrivate.Name) -join ', ')"
}

$matching = @()
foreach ($rule in (Get-NetFirewallRule -Direction Inbound -Enabled True -ErrorAction SilentlyContinue)) {
    $portFilter = Get-NetFirewallPortFilter -AssociatedNetFirewallRule $rule -ErrorAction SilentlyContinue
    if ($null -eq $portFilter) { continue }
    $ports = @($portFilter.LocalPort | ForEach-Object { [string]$_ })
    if ($ports -contains '8883' -or $ports -contains 'Any') {
        $addressFilter = Get-NetFirewallAddressFilter -AssociatedNetFirewallRule $rule -ErrorAction SilentlyContinue
        $matching += [pscustomobject]@{
            Name = $rule.DisplayName
            Action = [string]$rule.Action
            Profile = [string]$rule.Profile
            LocalPort = ($ports -join ',')
            RemoteAddress = (($addressFilter.RemoteAddress | ForEach-Object { [string]$_ }) -join ',')
        }
    }
}

$badAllow = @($matching | Where-Object {
    $_.Action -eq 'Allow' -and ($_.Profile -match 'Any|Public' -or $_.RemoteAddress -match 'Any')
})
$goodAllow = @($matching | Where-Object {
    $_.Action -eq 'Allow' -and $_.Profile -match 'Private' -and $_.LocalPort -eq '8883' -and $_.RemoteAddress -match 'LocalSubnet'
})
if ($badAllow.Count -gt 0) {
    Write-Output 'FAIL: Broad/Public inbound allow rule(s) match port 8883:'
    $badAllow | ForEach-Object { Write-Output "  $($_.Name) profile=$($_.Profile) remote=$($_.RemoteAddress)" }
    $failed = $true
} elseif ($goodAllow.Count -gt 0) {
    Write-Output 'PASS: Found an enabled TCP 8883 allow rule limited to Private/LocalSubnet.'
} else {
    Write-Output 'WARN: No matching Private/LocalSubnet allow rule was found; Windows default inbound policy may still block the port.'
}

foreach ($address in $addresses) {
    $probe = Test-NetConnection -ComputerName $address -Port 8883 -WarningAction SilentlyContinue
    Write-Output "Local probe $address`:8883 TcpTestSucceeded=$($probe.TcpTestSucceeded)"
}
Write-Output 'A same-laptop probe does not prove LAN reachability. Test from a trusted LAN device, then test from an external network with no router forwarding; both results must be recorded separately.'

if ($failed) { exit 1 }
exit 0
