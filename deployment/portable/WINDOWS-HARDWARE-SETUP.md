# Windows 11 and Machine A preparation

This guide is for the friend's Windows 11 laptop using Docker Desktop and one
physical ESP32 with an MPU6050 and DS18B20. It does not start services or flash
firmware. The broker endpoint is still unknown, so the broker certificate,
`.env`, and final hardware package are not ready.

Developer-side results do not count as tests of this laptop, its home Wi-Fi, or
the physical device. Classify each result as **LOCAL SOFTWARE TEST**,
**CONTAINER INTEGRATION TEST**, **REMOTE HARDWARE TEST**, or **FINAL END-TO-END
TEST**. Use the [Machine A acceptance and evidence checklist](HARDWARE-ACCEPTANCE-CHECKLIST.md)
to record outcomes. Remote results remain unverified until the friend supplies
the test results and reviewed evidence.

## 1. Prepare Windows and Docker Desktop

1. Install Docker Desktop with the WSL 2 backend and Linux containers enabled.
2. Install a WSL 2 Linux distribution and enable Docker Desktop integration for
   that distribution in Docker Desktop settings.
3. Keep the repository and protected files inside the WSL Linux filesystem,
   for example `~/ForgeGuard` and `~/ForgeGuard-secrets`. Do not place secret
   files under `/mnt/c`; Unix owner/mode checks and Compose file-secret access
   are more predictable on the WSL filesystem.
4. In PowerShell, list the available distributions:

   ```powershell
   wsl.exe --list --quiet
   ```

5. Substitute the selected distribution name for `Ubuntu` below. Confirm
   Docker Desktop is running and its WSL integration works:

   ```powershell
   wsl.exe --distribution Ubuntu --exec bash -lc "docker info --format '{{.ServerVersion}}'"
   wsl.exe --distribution Ubuntu --exec bash -lc "docker compose version"
   ```

Clone/copy ForgeGuard into `~/ForgeGuard` inside that distribution. Do not
copy the old CA, CA passphrase, MySQL credentials, or bridge key to the laptop.

### PowerShell menu and direct commands

The operator scripts are in `deployment/portable/` in the WSL checkout. Open
Windows PowerShell 5.1 and use the selected WSL distribution and Linux account:

```powershell
$Distro = 'Ubuntu'
$LinuxUser = '<friend-wsl-username>'
$Portable = "\\wsl.localhost\$Distro\home\$LinuxUser\ForgeGuard\deployment\portable"
Set-Location $Portable
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\ForgeGuard-Menu.ps1 -DistroName $Distro
```

The bypass applies only to that PowerShell process; it does not change the
machine execution policy. Direct commands use the same scripts:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\ForgeGuard-Setup.ps1 -DistroName $Distro
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\ForgeGuard-Start.ps1 -DistroName $Distro
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\ForgeGuard-Status.ps1 -DistroName $Distro
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\ForgeGuard-Logs.ps1 -DistroName $Distro
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\ForgeGuard-Backup.ps1 -DistroName $Distro
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\ForgeGuard-Stop.ps1 -DistroName $Distro
```

`setup` checks prerequisites, `.env`, certificates, key matches, broker SANs,
secrets, permissions and Compose rendering; it does not start services.
`start` follows the existing ordered WSL launcher, waits on services that have
healthchecks, shows Dashboard/Grafana URLs and probes their local HTTP health.
Mobius has no verified application healthcheck; confirm CSE readiness
separately. `status` lists Compose state and probes the local URLs. `logs`
redacts common credential patterns before printing recent logs. `backup`
requires interactive confirmation, pauses MQTT ingestion briefly, and verifies
gzip archives and SHA256 checksums. `stop` stops services without removing
volumes. Startup failure is reported for diagnosis and does not automatically
stop or remove services.

The scripts expect the repository at `~/ForgeGuard` in the selected WSL
distribution. Pass its actual name through `-DistroName` if it is not Ubuntu.

### Certificate and secret transfer

The trusted CA operator prepares the deployment identity package only after
the friend's broker endpoint is confirmed and the broker certificate is
issued. Transfer it through an approved encrypted file-transfer channel or an
encrypted removable device; send its decryption material through a separate
authenticated channel. Verify the package SHA256 with the operator before
unpacking. Do not use chat, email attachments, screenshots, or Git for private
keys. The friend receives only `ca-trust-bundle.pem`, `broker.crt`,
`broker.key`, `bridge.crt`, and `bridge.key` in the server/bridge package.

Unpack into a protected WSL directory outside the repository. The CA private
key, CA passphrase, CA database, and recovery bundle never leave the operator's
machine. Transfer Machine A's client certificate and private key separately
to its protected hardware staging directory; do not place those files in the
server/bridge package. The bridge private key remains on the laptop and must
not be copied to the ESP32. Keep all secret files out of `.env`; it contains
only paths and non-secret endpoint settings.

The local `setup` preflight checks the actual key/certificate matches and
broker SAN. File-backed Compose secrets do not remap ownership or mode. Use
the documented service group IDs and the preflight's suggested restrictive
permissions; do not make private keys world-readable to work around a WSL
permission problem. Verify access on the deployment host before starting.

## 2. Discover and stabilize the private LAN endpoint

The launcher queries Windows during `setup` and every `start`. It considers
only active physical Wi-Fi/Ethernet adapters with an RFC1918 IPv4 address and
gateway, excludes Docker/WSL/VPN/virtual interfaces, and requires the selected
Windows network profile to be Private. It prints the selected interface and
address and saves the bind address in the mode-600 `.env` file. It does not
change `FORGEGUARD_MQTT_DEVICE_HOST`, which is the certificate endpoint.

If multiple eligible adapters are active, setup stops and displays the
candidates. Set `FORGEGUARD_MQTT_INTERFACE_ALIAS` once in `.env` to select the
trusted home Wi-Fi or Ethernet adapter; the launcher still redetects its IP at
each start. If the home network is Public in Windows, mark only that trusted
home connection Private before setup. Do not mark public Wi-Fi as Private.

After setup displays the address, reserve it for the laptop in the home
router's DHCP settings, then rerun setup to confirm the same address. Provide
that reserved address to the CA operator. Do not use the current developer
laptop's address, a public address, or a guessed hostname. The certificate
must have `DNS:mosquitto` for the bridge and the verified endpoint SAN for
Machine A. `.env` stores the detected bind IP automatically; set
`FORGEGUARD_MQTT_DEVICE_HOST` once to the exact IP or private DNS name covered
by the issued broker certificate. Do not put passwords or private keys in
`.env`.

For this home-Wi-Fi deployment, the recommended choice is a router DHCP
reservation plus an IP SAN. It is simple for the ESP32 and does not depend on
mDNS or router-specific local DNS features. A stable private DNS name is also
valid if the router provides a static local record and the ESP32 uses that DNS
resolver; in that case the DNS SAN stays stable while the launcher refreshes
the host bind IP. Do not automate certificate renewal on the friend's laptop:
the CA key stays with the trusted operator. If the reserved IP changes, stop
and have the CA operator review and issue a replacement certificate after
confirming the new endpoint.

At each later start, an IP-SAN mismatch causes a fail-closed error and the
launcher leaves the configured certificate endpoint unchanged. A DNS SAN may
keep working across IP changes, but the home DNS record must be updated to the
new laptop address and resolve from the ESP32. TLS hostname verification
remains enabled in both bridge and firmware.

## 3. Restrict Windows Firewall

The launcher refuses a selected Windows network profile other than `Private`.
After the broker certificate and Compose configuration are ready, run
PowerShell as Administrator once to add an inbound rule limited to the Private
profile and local subnet:

```powershell
New-NetFirewallRule `
  -DisplayName 'ForgeGuard MQTT TLS Private LAN' `
  -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8883 `
  -Profile Private -RemoteAddress LocalSubnet

New-NetFirewallRule `
  -DisplayName 'ForgeGuard MQTT TLS Public Block' `
  -Direction Inbound -Action Block -Protocol TCP -LocalPort 8883 `
  -Profile Public -RemoteAddress Any
```

Do not add an Internet-facing allow rule, router port forward, or rule for
ports 1883, 3000, 7579, or 3306. The Compose file binds MQTT 8883 to the
verified private host address and binds dashboard/Grafana to loopback. Docker
Desktop host-port forwarding and Windows Firewall behavior must be verified
on this laptop: test a connection from a trusted device on the same Wi-Fi and
confirm a connection from outside that LAN is blocked before treating the
broker as private.

The read-only verifier reports active network profiles, enabled inbound rules
matching TCP 8883, endpoint resolution, and a local TCP probe. Run it from
PowerShell; it does not alter firewall policy:

```powershell
.\deployment\portable\verify-windows-firewall.ps1 -BrokerAddress '<confirmed-private-endpoint>'
```

Treat the local probe only as a local listener check. Record a separate
successful same-LAN probe from a trusted device and a failed probe from an
external network. The endpoint must be DHCP-reserved or a verified private
DNS name before signing; do not use public DNS/IP or router forwarding.

Node-RED has an application-level `/healthz` readiness probe after its flow is
deployed. Mobius currently has no healthcheck: the former TCP-only probe did
not prove its oneM2M handler or database readiness. The launcher can wait for
the Mobius container to be running, but an operator must verify its CSE and
database readiness separately before starting telemetry delivery.

The broker uses the existing static ACL for publish and message-delivery
authorization, plus a small Mosquitto plugin for SUBSCRIBE authorization. The
plugin permits only `telemetry-bridge` to subscribe to the exact
`devices/machine-a/telemetry` filter. Machine A is publish-only. Cross-device,
wildcard and other subscriptions receive MQTTv5 Not Authorized; this closes
the static ACL behavior where a filter could be acknowledged but its messages
were withheld. Local acceptance uses the synthetic-only test script at
`deployment/portable/tests/test_mqtt_subscribe_acl.py`. Repeat the authorization
checks on the friend's deployment after the broker certificate is finalized.

## 4. Start, check, back up and stop

Only after the endpoint/SAN, signed broker certificate, protected local secret
files, Mobius configuration, and bridge ACP identity are ready, use the
PowerShell scripts in section 1. `setup` runs preflight only; `start` builds
and starts services in dependency order. The first build requires internet
access for pinned container bases and build packages. The broker image remains
based on Mosquitto 2.0.23; a separately built ACL guard rejects unauthorized
SUBSCRIBE filters. The deploy-time TLS certificate and private LAN endpoint
must still be confirmed before `start` can pass preflight.

`status` reports Compose state and local Dashboard/Grafana HTTP health. `logs`
shows recent output with common secret patterns redacted. `backup` requires an
interactive confirmation, pauses MQTT ingestion briefly, and verifies archive
checksums. `stop` retains all persistent volumes. Dashboard and Grafana are
available only on the laptop at `http://127.0.0.1:8766` and
`http://127.0.0.1:3000`; do not bind either service to the LAN. The container
listens internally on 8765; Compose publishes it on host loopback port 8766.

## 5. Machine A wiring and firmware

Power off the ESP32 before wiring. The V4 source and
[`README-V4.md`](../../firmware/machine-a/README-V4.md) specify:

| Part | ESP32 connection |
|---|---|
| MPU6050 SDA | GPIO 21 |
| MPU6050 SCL | GPIO 22 |
| MPU6050 address | `0x68` |
| DS18B20 data | GPIO 4 |
| Sensor grounds | Common ESP32 GND |

Power each breakout according to its board markings and datasheet; ESP32 GPIO
logic is 3.3 V. For a bare DS18B20 (or a module without an onboard pull-up), use
the required data-line pull-up to 3.3 V. Verify the actual ESP32 board pinout
and sensor breakout before powering it.

Machine A V4 uses the exact telemetry topic
`devices/machine-a/telemetry`, QoS 1, UTC timestamps, and a per-boot sequence.
The existing V4 README describes its libraries and local secrets header. That
header must contain the verified Wi-Fi settings, broker endpoint, CA
certificate, Machine A client certificate, and its matching private key. The
key is compiled into the firmware image; protect both the header and compiled
image as credentials. Never include the CA key/passphrase, bridge key, or
database/Mobius administrator credentials in the hardware package.

An owner-only Machine A staging bundle now exists outside the repository at
`~/ForgeGuard-secrets/hardware-package-machine-a-v4/`. It includes V4 source,
the public CA and Machine A certificates, the Machine A private key, and a
placeholder secrets header. It is not transfer-ready and has not been
transferred because the broker endpoint and Wi-Fi settings are pending. Once
finalized, transfer it through an approved secure channel. Do not flash until
the friend confirms the board and wiring and the user approves hardware work.

### V4 build and upload steps

After the broker endpoint and certificate SAN are verified, the device bundle
is finalized, and the hardware owner explicitly approves flashing:

1. Install the ESP32 Arduino core, OneWire, DallasTemperature, and
   ArduinoMqttClient from an approved source.
2. Place `ForgeGuard_Machine_A_V4.ino` in the Arduino sketch directory with the
   local ignored `forgeguard_secrets.h` beside it. Complete that header using
   only the Machine A identity and verified broker endpoint. Do not copy it
   into Git or screenshots.
3. Connect the confirmed ESP32 board to the Windows laptop. In Arduino IDE,
   open the V4 sketch, select the board matching the actual module, then select
   the detected serial port. Compile before uploading.
4. Review the selected board, port, and build result. Upload only after the
   hardware owner approves. Protect the generated firmware image because the
   device private key is embedded in it.
5. Open the serial monitor and check sensor validity, UTC clock readiness,
   increasing per-boot sequence numbers, and publish acknowledgements. Do not
   collect or share output that contains credentials or key material.
6. Follow the acceptance checklist for LAN mTLS, topic ACL, bridge/Mobius
   delivery, dashboard visibility, and evidence collection. A successful
   compile or upload alone is not hardware or end-to-end acceptance.

Never modify or flash Machine A V3 as part of this procedure.

## 6. Troubleshooting and recovery

- **`setup` reports more than one eligible adapter:** set
  `FORGEGUARD_MQTT_INTERFACE_ALIAS` in the local `.env` to the trusted home
  Wi-Fi or Ethernet adapter, then run `setup` again. Do not choose a VPN,
  Docker, WSL, or virtual interface.
- **The broker endpoint or certificate SAN does not match:** do not edit the
  saved certificate endpoint to make startup proceed. Reconfirm the router's
  DHCP reservation and ask the CA operator to review the SAN and issue a
  replacement certificate if the endpoint changed.
- **A required secret or certificate is reported missing:** check that the
  external protected directories in `.env` contain the expected files and
  that the WSL user and container identities can read them. Do not paste
  secret values into a terminal transcript, issue, screenshot, or chat.
- **Node-RED or Grafana is unavailable:** run the launcher's `status` and
  `logs` commands from section 4. Node-RED's health endpoint only becomes
  ready after its snapshot flow is deployed; Grafana readiness does not prove
  that live telemetry exists.
- **Mobius reports unavailable:** its Compose project intentionally has no
  TCP-only healthcheck. Confirm the oneM2M CSE and database readiness using
  the operator procedure before enabling telemetry delivery.
- **A backup must be restored:** follow
  [`README.md`](README.md)'s backup instructions and
  [`RESTORE-TEST.md`](RESTORE-TEST.md). First verify restore using a
  disposable database and disposable volumes. Never restore over the
  existing MySQL data or named volumes as a troubleshooting shortcut.

The trusted CA operator keeps the CA private key and passphrase. The friend
receives only the public CA certificate, the broker identity files, and the
separately packaged Machine A client identity needed for hardware testing.
