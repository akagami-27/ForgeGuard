# ForgeGuard

ForgeGuard is a defensive IIoT monitoring project. **Machine A is the only
production device:** one physical ESP32, MPU6050 and DS18B20 running Machine A
V4. The Python simulator is laboratory material and is not a production
device.

## Architecture

```text
Machine A (ESP32, mTLS)
  -> Mosquitto (private LAN listener and topic ACL)
  -> Security and Telemetry Bridge (validation, Mobius ingestion, SQLite state)
  -> Mobius oneM2M

Bridge SQLite state -> read-only Node-RED snapshot API -> Dashboard API and UI
                                           -> provisioned Grafana dashboards
```

The browser uses the Dashboard API. It does not connect to MySQL, Mobius or
MQTT directly. Synthetic fallback data is labelled as synthetic and is not
evidence of live hardware telemetry.

## Repository guides

- [Portable deployment](deployment/portable/README.md)
- [Windows 11 and Machine A handover](deployment/portable/WINDOWS-HARDWARE-SETUP.md)
- [Backup and restore verification](deployment/portable/RESTORE-TEST.md)
- [System architecture](ARCHITECTURE.md)
- [Mobius MySQL operations](third_party/mobius/FORGEGUARD-MYSQL.md)
- [Mobius creator authorization patch](third_party/mobius/FORGEGUARD-CREATOR-AUTHORIZATION.md)

## Screenshots

### ForgeGuard dashboard

| Overview | Machine monitoring |
|---|---|
| ![Dashboard overview](docs/screenshots/dashboard/overview.png) | ![Machine monitoring](docs/screenshots/dashboard/machine-monitoring.png) |

| Live telemetry | Security events |
|---|---|
| ![Live telemetry](docs/screenshots/dashboard/live-telemetry.png) | ![Security events](docs/screenshots/dashboard/security-events.png) |

| Analytics report | Exported report |
|---|---|
| ![Analytics report](docs/screenshots/dashboard/analytics-report.png) | ![Exported report](docs/screenshots/dashboard/exported-report.png) |

![System settings](docs/screenshots/dashboard/system-settings.png)

### Grafana monitoring

| Machine monitoring | Security monitoring |
|---|---|
| ![Grafana machine monitoring](docs/screenshots/grafana/machine-monitoring.png) | ![Grafana security monitoring](docs/screenshots/grafana/security-monitoring.png) |

## Current verification status

The repository contains the Node-RED snapshot flow, Grafana provisioning,
dashboard integrations, bridge validation and operator-managed Mobius
migrations. Offline tests and static Compose validation have passed in the
development environment. **This is not runtime, LAN, or hardware acceptance.**
No live Machine A telemetry has been confirmed, the broker certificate is
pending the deployment laptop's verified DHCP-reserved endpoint, and the
Windows firewall and mTLS/ACL acceptance tests remain deployment tasks.

Two Mobius security actions also remain before hardware deployment:

- The creator-bypass restriction is opt-in. The current local Mobius
  configuration does not enable it and therefore retains compatibility mode.
- The privileged-origin credential was resealed locally, but the running
  Mobius process has not been restarted to load it or tested with the new
  identity. Keep deployment blocked until that controlled activation and
  authentication check are complete.

## Secrets and certificates

Do not commit `.env` files, local Mobius configuration, database secrets,
private keys, CA passphrases, firmware credential headers, backups, or
credential-bearing evidence. The CA private key and passphrase stay with the
trusted CA operator. Machine A receives only its device credentials through
an approved secure transfer process. Review the staged file list before any
commit; do not use `git add .` for this repository.
