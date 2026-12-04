# ForgeGuard portable hardware-test deployment

This is a deployment foundation for the friend's laptop. It reuses the
existing MySQL and Mobius Compose projects and adds only Mosquitto, the
existing telemetry bridge, Node-RED, Grafana, and the existing dashboard.
The complete stack has not been deployed on the friend's laptop. A separate,
disposable developer-side container test exercised the pipeline with explicitly
synthetic telemetry.

The production device is one physical Machine A (ESP32, MPU6050, DS18B20).
The Python simulator remains lab-only. The browser has no database
credentials. Until the bridge receives valid telemetry, the dashboard shows
its labelled synthetic fallback; it must never imply those readings are live.

Use the [Windows 11 setup guide](WINDOWS-HARDWARE-SETUP.md) and
[Machine A acceptance/evidence checklist](HARDWARE-ACCEPTANCE-CHECKLIST.md)
for handover. Classify every result as LOCAL SOFTWARE TEST, CONTAINER
INTEGRATION TEST, REMOTE HARDWARE TEST, or FINAL END-TO-END TEST. No remote
hardware or final end-to-end acceptance is claimed until the friend supplies
reviewed results from the deployment site.

## Services and current readiness

Readiness is scoped by environment. Local disposable container verification
does not establish that the complete Compose deployment works on the friend's
Windows host or that physical hardware has connected.

| Integration | Configured in source | Static validation | Runtime pending | Runtime verified |
|---|---|---|---|---|
| Node-RED snapshot/readiness | Yes | Flow validator passed | Developer disposable runtime verified with synthetic data; target laptop pending | No target-host verification |
| Grafana datasource/dashboards | Yes | Grafana validator passed | Plugin and dashboard queries verified in disposable runtime; target laptop pending | No target-host verification |
| Dashboard snapshot adapter | Yes | API/frontend tests passed | Nine routes and synthetic snapshot verified locally; target laptop pending | No target-host verification |
| Broker TLS, ACL and LAN endpoint | Plugin/ACL configured; friend SAN pending | Compose validation passed | mTLS, publish ACL and strict SUBSCRIBE plugin tested locally; target laptop pending | No target-host verification |

| Component | Reused implementation | Configured in source | Static validation | Runtime verification |
|---|---|---|
| MySQL 8.4.13 | `deployment/mysql/compose.yaml` | Configured | Compose validation passed | Target-host runtime pending |
| Mobius 3.0.1 | `deployment/mobius/compose.yaml` and vendored Dockerfile | Internal MySQL/API networks; no host port | Compose validation passed | Runtime pending |
| Mosquitto | Custom image based on pinned `eclipse-mosquitto:2.0.23` | mTLS listener, static device ACL and SUBSCRIBE guard configured | Plugin build and isolated SUBACK tests passed | Friend LAN, endpoint SAN and firewall pending |
| Telemetry bridge | `bridge/telemetry_bridge.py`, pinned Paho requirement | Sole MQTT consumer/Mobius writer; synthetic source is explicit | 19 bridge tests and disposable delivery/restart checks passed | Physical Machine A pending |
| Node-RED | Custom pinned image and `nodered/flows.json` | Read-only bridge SQLite snapshot and `/healthz` configured | Flow validator plus disposable health/snapshot checks passed | Friend-laptop deployment pending |
| Grafana | Pinned image, Infinity plugin 3.6.0 and provisioning | Node-RED datasource and Machine A/Security dashboards configured | Validator and disposable datasource/panel queries passed | Friend-laptop deployment pending |
| Dashboard | Existing nine-page API/frontend | Node-RED snapshot provider configured | 17 API/provider tests and frontend smoke passed; nine routes verified | Friend-laptop deployment pending |

Developer-side disposable runtime checks used synthetic telemetry. The live
Mobius/MySQL services were used for the authorized integration check; MySQL was
not restarted. No target-host runtime or physical-device acceptance is claimed.

New service images use exact version tags (no `latest`):
`eclipse-mosquitto:2.0.23` as the custom broker base,
`nodered/node-red:5.0.10`,
`grafana/grafana:13.2.7`, and `python:3.12.16-slim-bookworm` for the local
bridge/dashboard images. These tags must still be exercised on the selected
friend-laptop architecture before deployment.

Node-RED's snapshot flow is configured as a read-only projection of the
bridge-owned SQLite state. It does not subscribe to MQTT, write Mobius, or
create a competing ingestion path. The dashboard validates its snapshot
contract. A disposable local runtime returned an explicitly synthetic snapshot;
the target deployment remains unverified. Grafana is provisioned with the
Infinity datasource and Machine A and Security dashboards; the plugin and
queries were exercised in the disposable test runtime.

Mobius bridge identity and ACP provisioning are operator tasks. The vendored
source has an opt-in `creatorBypassPolicy=restricted` policy; compatibility
mode remains the default and deployment configuration does not enable it.
Focused mocked authorization tests pass, but disposable HTTP/database
acceptance remains pending. See
[`deployment/mobius/BRIDGE-ACP-PROVISIONING.md`](../mobius/BRIDGE-ACP-PROVISIONING.md)
and [`third_party/mobius/FORGEGUARD-CREATOR-AUTHORIZATION.md`](../../third_party/mobius/FORGEGUARD-CREATOR-AUTHORIZATION.md).

## Network layout

- MySQL and Mobius remain in the existing `forgeguard_mysql_backend`
  `internal: true` network. No IoT device joins it, and neither service publishes
  a host port.
- The portable `mqtt_private` network contains only Mosquitto and the bridge.
  Mosquitto publishes TCP 8883 only on the verified address set in
  `FORGEGUARD_MQTT_BIND_ADDRESS`.
- The bridge is the only service attached to both MQTT and the isolated Mobius
  API network. It forwards to Mobius over that network and has no MySQL
  network membership or credentials.
- Node-RED joins the app and Mobius API networks. Mobius alone joins the MySQL
  backend network. Grafana and dashboard join the
  internal app network. Node-RED has no host port. Grafana is bound to host
  loopback on 3000; dashboard is bound to host loopback on 8765.
- Set the host firewall to permit TCP 8883 only from the trusted private LAN.
  Verify Docker Desktop/Engine applies the selected bind address on the friend's
  operating system. Do not create a router port-forward, public firewall rule,
  plaintext 1883 listener, or public dashboard port.

The Mosquitto server certificate must include `DNS:mosquitto` for the bridge's
container-to-container TLS connection, plus the exact hostname and/or private
IP the ESP32 will use. Do not fill the friend-specific SAN until that laptop's
LAN is inspected. A DHCP reservation is recommended if using an IP SAN; if
using DNS, verify the ESP32 can resolve that private name. The broker port
binding and certificate SAN are separate settings and both must match the
deployment.

The ACL allows CN `machine-a` to publish only to its telemetry topic and CN
`telemetry-bridge` to read only that topic. The SUBSCRIBE guard allows only the
bridge to subscribe to the exact Machine A telemetry filter; it returns
MQTTv5 Not Authorized for Machine A, cross-device, wildcard, and other filters.
Publish and delivery checks continue through the existing static ACL. No
anonymous access is enabled. The focused test is
`deployment/portable/tests/test_mqtt_subscribe_acl.py`; its payload is
synthetic and must run only against an isolated broker.

## PKI package and local secrets

The CA signing key and passphrase stay with the trusted CA operator, never on
the friend's deployment laptop. CA v2 and the Machine A and bridge client
certificates now exist outside Git. The broker key and CSR exist, but the
broker certificate and deployment package are blocked until the friend's exact
LAN endpoint is verified. After broker issuance, package only the public CA
trust bundle, broker certificate/private key, and bridge certificate/private
key in an external protected directory referenced by `FORGEGUARD_PKI_DIR`.
Package Machine A credentials separately for the ESP32. Do not put its private
key in the server/bridge package.

File-backed Compose secrets do not remap file ownership or mode. The expected
Linux container identities are MySQL 999, Mosquitto 1883, bridge 10001, and
Grafana 472. Before use, verify the actual image identities for the selected
platform and set each local secret to owner-root/group-that-service, mode 640
(or stricter if the service can read it). The parent directory can be mode 711
so a service can traverse to its known file without listing the directory.
For example, use numeric `chgrp` values and inspect with `stat`; never solve a
read problem by making files world-readable. Windows Docker Desktop/WSL ACL
translation requires a live, read-only permission check before deployment.

`setup` creates `deployment/portable/.env` with mode 600 if absent, detects the
Windows host LAN address, and saves the bind address there. Set the certificate
endpoint and external paths locally; use only non-secret values and simple
absolute paths without quotes or spaces:

- `FORGEGUARD_MQTT_BIND_ADDRESS`: detected from the active physical Windows
  Wi-Fi/Ethernet adapter during `setup` and rechecked during `start`. The
  selected private IPv4 and interface are saved to `.env`. Loopback, virtual,
  Docker, WSL, VPN, and non-RFC1918 addresses are excluded. If several
  eligible interfaces remain, set `FORGEGUARD_MQTT_INTERFACE_ALIAS` to one
  listed interface name rather than allowing the launcher to guess.
- `FORGEGUARD_MQTT_DEVICE_HOST`: exact private hostname or IP the ESP32 will
  use; it must match the broker certificate SAN. If it is an IP and the host
  address changes, startup stops without rewriting the certificate endpoint.
  If it is DNS, the bind address can be refreshed with a warning, but the home
  DNS record must resolve to the laptop for the ESP32.
- `FORGEGUARD_PKI_DIR`: absolute external path to the v2 broker/bridge package.
- `FORGEGUARD_SECRET_DIR`: absolute external directory containing
  `mobius_bridge_origin` and `grafana_admin_password`.
- `FORGEGUARD_MOBIUS_CIN_URL`: operator-created Mobius ContentInstance
  collection URL reachable as `mobius:7579` on the backend network.
- `FORGEGUARD_BACKUP_DIR`: absolute path on encrypted storage, outside Git.

Keep MySQL secrets in `deployment/mysql/secrets/` with the separate MySQL
deployment's required permissions. Keep Mobius `conf.json` and
`conf.seal.json` local and protected. Do not put credentials in `.env`, Compose,
Git, or shell arguments. The bridge origin must be a dedicated least-privilege
Mobius identity; Mobius source confirms `superUser` bypasses ACP checks.

Before deployment, `deployment/portable/validate-secrets.sh` checks metadata
and required paths without reading or printing secret contents. Its optional
`--docker-check` mode uses one-shot containers from pinned images already
present locally to test readability as the expected UIDs/GIDs. If an image is
missing, it fails without pulling it. Windows/WSL file-backed secret access
still requires validation on the target host.

## Required laptop software and hardware network

- Docker Engine or Docker Desktop with Linux containers and Docker Compose v2
  (Compose v2.20 or later is recommended for the `--wait` option).
- Linux, or Windows with WSL2 and Docker Desktop WSL integration. Keep the
  repository and secrets on the WSL Linux filesystem where Unix permissions
  work predictably.
- `bash`, `python3`, `gzip`, and `sha256sum` for the operator script.
- A trusted private Wi-Fi/LAN shared by the ESP32 and deployment laptop. Give
  the laptop a DHCP reservation or verified private DNS name. Set the trusted
  home Wi-Fi connection to the Windows Private profile. Allow MQTT 8883 only on
  that Private profile from LocalSubnet; no Internet-facing rule or router
  forwarding.
- Arduino IDE or PlatformIO and the supported ESP32 toolchain on the laptop
  used to build/flash Machine A V4. No firmware is built or flashed by this
  deployment.

The current laptop's WSL address and `broker.forgeguard.local` are not assumed
to work on the friend's network. See
[`WINDOWS-HARDWARE-SETUP.md`](WINDOWS-HARDWARE-SETUP.md) for Windows/Docker
Desktop prerequisites, endpoint discovery, firewall guidance, and the V4
sensor wiring checklist.

## Windows operator commands

The PowerShell menu and action scripts in this directory call the existing WSL
launcher after checking Windows 11, Docker Desktop, WSL integration, Docker
Engine and Compose. `ForgeGuard-Start.ps1` shows local dashboard/Grafana URLs
and probes their actual HTTP endpoints. `ForgeGuard-Stop.ps1` invokes `stop`,
which retains volumes. `ForgeGuard-Backup.ps1` invokes the interactive backup
workflow, which verifies gzip archives and SHA256 checksums. Logs pass through
a redaction filter before PowerShell prints them.

The scripts expect the repository at `~/ForgeGuard` in the selected WSL
distribution. See `WINDOWS-HARDWARE-SETUP.md` for copy/paste commands.

Local operator-script checks are in `tests/ForgeGuard.Tests.ps1` (Pester 3+)
and `tests/test_certificate_san.sh`. The disposable MQTT authorization test is
`tests/test_mqtt_subscribe_acl.py`; it requires an isolated test broker and
test credentials, and must never target the friend's or development broker.

## Operator commands

From this directory, on the deployment laptop:

```sh
./forgeguard.sh setup
./forgeguard.sh start
./forgeguard.sh status
./forgeguard.sh logs
./forgeguard.sh backup
./forgeguard.sh stop
```

`setup` checks Docker/Compose, local config, PKI/secret file presence and
permissions, and Compose rendering. It creates only a mode-600 placeholder
`.env` if absent; it does not generate secrets or certificates. `start` waits
for MySQL, creates the portable networks and containers without starting them,
waits for the Mobius container to be running (not application/database healthy),
and then starts the portable services. Node-RED has a flow-level health probe;
Mobius has no healthcheck because no reliable application probe was verified.
`stop` stops services
in reverse order without removing containers, networks, or volumes. `status`
and `logs` do not print secret file contents.

`backup` writes a gzip-compressed MySQL logical dump, then asks before briefly
stopping portable services to archive their persistent volumes. The output
directory must be encrypted storage; the script does not encrypt archives.
Check the script's actual archive contents before treating credentials or
configuration as backed up. The CA private key and passphrase must never be
included in a deployment backup.

For restore, first verify `SHA256SUMS`, then stop Mobius and the portable
services. Restore the SQL dump only into an empty, dedicated ForgeGuard
database using an administrator-controlled restore account; never merge it
into a populated database. Restore volume archives only into the matching
ForgeGuard portable volume names, after preserving any current volumes.
Follow `deployment/mysql/README.md` for MySQL restore details. Verify the
migration ledger, bridge outbox, broker persistence, and Node-RED/Grafana state
before starting services. Never restore `mobiusdb.sql` into an existing
database; the vendored schema dump contains destructive DDL.

## Compose reuse and persistent data

`forgeguard.sh` orchestrates the existing MySQL and Mobius Compose files and
then this portable Compose file. It does not redefine either service. On
`start`, it first creates portable networks and containers without starting
them, then starts Mobius on the new Mobius API network, and finally starts the
portable services. MySQL
uses `forgeguard_mysql84_data`; portable state uses
`forgeguard_portable_mosquitto_data`, `forgeguard_portable_mosquitto_logs`,
`forgeguard_portable_bridge_state`,
`forgeguard_portable_nodered_data`, and `forgeguard_portable_grafana_data`.
Never use `down -v`, `volume prune`, or reset commands as part of routine setup
or stop.

## Verification limits and blockers

The custom Mosquitto guard image was built and tested in an isolated internal
network. The five disposable integration containers and their networks were
removed afterward. The existing development MySQL/Mobius services were not
restarted during the Windows handover work. CA v2 and client certificates stay
in the external CA workspace; the old CA remains untouched. Compose
configuration, permissions, Windows LAN binding/firewall, and recovery still
need target-host verification. Hardware mTLS and end-to-end physical delivery
are not yet verified.

Before hardware testing, confirm the friend's LAN endpoint and DHCP
reservation/private DNS, issue and verify the broker certificate with both
`DNS:mosquitto` and the verified endpoint SAN using the CA-operator workflow in
`pki/ca-v2/README.md`, prepare protected deployment secrets and Mobius runtime
configuration, and provision the bridge AE/container with a least-privilege
origin/ACP. The local pipeline was exercised with synthetic telemetry; Node-RED,
Grafana, and dashboard behavior still needs target-host verification. Then
repeat MQTT mTLS/ACL acceptance with the issued certificate and perform the
physical ESP32 test. Do not start the complete deployment until the endpoint
certificate and protected deployment package are ready.
