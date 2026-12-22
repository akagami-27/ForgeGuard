# Secure MQTT preparation for physical Machine A

This directory documents the earlier standalone secure-MQTT preparation
profile. The current portable deployment uses the broker configuration under
`deployment/portable/mosquitto/` and its Compose service instead. Do not treat
the older standalone profile or its endpoint assumptions as the active
production configuration. Keep this guide as historical deployment context
until the standalone profile is deliberately retired.

The prepared listener accepts MQTT only on TLS port 8883, requires a client
certificate signed by the configured CA, maps its certificate Common Name to
the ACL username, and has no plaintext 1883 listener. `machine-a` can publish
only to `devices/machine-a/telemetry`; `telemetry-bridge` can read only that
topic. Device clients cannot subscribe to telemetry or publish under another
identity.

## Certificate and secret prerequisites

- Issue a client certificate whose Common Name is exactly `machine-a` from the
  protected ForgeGuard CA. The existing `sensor01` and `sensor02` certificates
  are lab identities and must not be used by Machine A.
- Issue a separate `telemetry-bridge` client certificate. Keep each private key
  outside the repository with owner-only access. Never copy private keys into
  `mosquitto/certs/`, firmware examples, Compose YAML, logs, or Git.
- The broker certificate SAN already contains `broker.forgeguard.local`; the
  ESP32 must connect using that DNS name so V4 hostname verification succeeds.
  The DNS name must resolve to the private Windows host interface reachable by
  the device. Do not connect by an IP that is absent from the certificate SAN.
- Mosquitto reads the broker private key from
  `/home/akagami/ForgeGuard-secrets/broker/broker.key`. Protect the CA key and
  never mount it into Mosquitto or the bridge.
- `pki/issue-client-certificates.sh` can issue Machine A and bridge identities
  after the CA operator provides a local mode-600 passphrase file through
  `FORGEGUARD_CA_PASSPHRASE_FILE`. Do not paste a passphrase into a terminal
  command or chat. The Machine A key and CSR have been prepared externally;
  signing remains an explicit operator step.
- Create `/var/lib/mosquitto` and `/var/log/mosquitto` with ownership for the
  Mosquitto service account before starting the profile. Persistence and logs
  are configured separately from the lab profile.

## WSL2 private-network access

WSL reports NAT networking and an observed private address of `172.24.115.23`;
this address can change after WSL restarts. The Windows Wi-Fi adapter had only
a link-local address during inspection. Verify the ESP32's actual trusted LAN
and the active Windows interface before configuring reachability.

If the ESP32 is on a trusted private subnet, a Windows port proxy can listen on
the Windows private LAN address at TCP 8883 and forward to the current WSL
address at TCP 8883. Scope the Windows Firewall allow rule to the ESP32's
trusted subnet and private profile. Refresh the proxy when the WSL address
changes. Do not bind the Windows listener to all addresses, create a router
port-forward, or allow the public profile. Keep the MySQL/Mobius internal
Docker network separate from MQTT and the IoT subnet.

No firewall rules, port proxies, host mappings, certificates, or running
services were changed by preparing these files. Validate the eventual path
with TLS hostname verification and an ACL-denial test before configuring the
physical firmware secret header.

## Logging and persistence

Mosquitto persists broker session state under `/var/lib/mosquitto/` and writes
connection/security diagnostics to `/var/log/mosquitto/forgeguard.log`. The
selected log categories do not include MQTT payload logging. Restrict access to
the log directory and configure log rotation before sustained operation.

## Current limitation

The secure profile is not running. No `machine-a` certificate has been issued,
the DNS/Windows-to-WSL path has not been tested from an ESP32 network, and no
broker ACL acceptance test has run against this profile. The stopped lab
segmentation container is not the production broker.
