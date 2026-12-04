# ForgeGuard architecture

## Physical inventory and production identity

ForgeGuard has one physical IIoT monitoring device:

| Device | Hardware | Identity | Production role |
| --- | --- | --- | --- |
| Machine A | ESP32, MPU6050, DS18B20, breadboard | `machine-a` | Physical sensor telemetry |

Machine A uses `firmware/machine-a/ForgeGuard_Machine_A_V4.ino`. The V3
firmware and Python simulator sources remain preserved for coursework and
previous lab exercises; they are not production devices or telemetry sources.
The dashboard production model contains only Machine A. Its current local
preview values are synthetic fallback data and must never be described as
measurements received from the ESP32.

## Intended data path

```text
Machine A ESP32
  → Mosquitto TLS/mTLS listener (8883)
  → telemetry security bridge
  → Mobius oneM2M IN-CSE / MachineA/telemetry ContentInstances
  → Node-RED integration
  → loopback Dashboard API
  → ForgeGuard dashboard
```

The bridge subscribes only to `devices/machine-a/telemetry`. Mosquitto maps the
Machine A certificate Common Name to the MQTT username and grants that identity
write access only to its telemetry topic. A separate bridge certificate reads
that one topic. The bridge checks topic ownership, payload identity, types,
measurement bounds, UTC freshness, and replay state before forwarding a
ContentInstance to an operator-provisioned Mobius container. It records
rejections without retaining the raw payload. The browser never connects to
MQTT, Mobius, or MySQL.

The V4 wire contract is retained unchanged:

```json
{
  "device_id": "machine-a",
  "timestamp": "2026-12-04T03:00:00Z",
  "sequence": 1,
  "temperature_c": 48.25,
  "vibration_rms_m_s2": 1.75,
  "machine_status": "OK"
}
```

The bridge maps `vibration_rms_m_s2` to the oneM2M content field `vibration`
and `machine_status` to `status`; it preserves the V4 input names in the
dashboard's normalized history. Sensor failure values are JSON `null` with
`machine_status: "ERROR"`. The bridge's default numeric limits are the
DS18B20 measurement range (-55 to 125 °C) and the MPU6050 ±2 g full-scale
envelope used by V4's raw-value conversion. They validate sensor plausibility,
not application-specific machine safety limits.

## Verified checkout state (2026-12-04)

- MySQL 8.4.13 and Mobius 3.0.1 are running and healthy on the internal-only
  `forgeguard_mysql_backend` Docker network. Mobius port 7579 has no host
  publication.
- No active Mosquitto, telemetry bridge, Node-RED, or Grafana service exists.
  A stopped Mosquitto segmentation-test container is unrelated to this path.
- `mosquitto/config/lab3-mtls.conf` is a lab candidate bound to `127.0.0.1`.
  It has no plaintext listener, disables anonymous access, requires client
  certificates, and maps certificate Common Names to ACL usernames. Its ACL is
  generic per-identity; it is not the final Machine A / bridge ACL.
- The available client certificates identify `sensor01` and `sensor02`; neither
  is the required `machine-a` identity. The `sensor02` SAN currently names
  `sensor01.forgeguard.local` and remains a lab-only mismatch.
- The broker certificate is valid for `broker.forgeguard.local` and
  `127.0.0.1`. Machine A must connect by the DNS name and Windows/WSL networking
  must resolve it to the private host endpoint; it must not connect by the LAN
  IP unless that IP is added to a newly issued broker certificate SAN.
- WSL2 is in NAT mode. The observed WSL address is dynamic (`172.24.115.23` at
  inspection). A Windows port proxy may be needed from a private Windows LAN
  address to the current WSL address, with a Windows Firewall rule scoped only
  to the device's trusted local subnet. No router port-forwarding or public
  firewall rule is part of this design. Refresh the proxy after WSL IP changes.
- The current Windows Wi-Fi adapter has only a link-local address at inspection;
  the actual ESP32 network and its route to the host have not been verified.
- The dashboard currently runs a loopback-only read-only API. Without a
  configured bridge state file it serves one clearly labelled synthetic
  Machine A fallback. The optional bridge-state reader is server-side and
  read-only. A Node-RED endpoint and authenticated Grafana embed are not yet
  configured.

## Security boundaries and remaining deployment steps

- Keep MQTT reachable only from the trusted private device network and
  server-side bridge. Do not attach the IoT device network directly to the
  MySQL/Mobius backend network.
- Issue a unique `machine-a` client certificate and a separate bridge
  certificate from the protected CA. Keep private keys outside Git and expose
  them only to the intended firmware provisioning process or bridge process.
  A Machine A key/CSR is pending under the external secrets directory; no
  certificate was signed because the protected CA key requires a passphrase
  file that was not supplied. The issuance helper requires a mode-600 local
  passphrase file and never prints its contents.
- Use the `forgeguard-secure.conf` listener and exact-topic ACL only after
  certificate paths, hostname resolution, host port proxying, and firewall
  scope have been checked. Do not replace or restart the existing lab config
  as a side effect of this preparation.
- Provision the Mobius AE/container with an operator-controlled origin before
  running the bridge. Give the bridge only the necessary oneM2M origin and
  network access; it must never receive MySQL credentials.
- Node-RED must consume verified Mobius content and expose a validated,
  read-only backend contract to the dashboard API. Grafana is a separate
  monitoring integration. Neither is represented as deployed today.
- Validate the exact MQTT TLS path, ACL denials, bridge-to-Mobius writes, and
  dashboard API flow before attaching the physical ESP32. No firmware has been
  flashed and no real sensor telemetry has been observed in this checkout.

No actuation path is included. Telemetry processing is read-only with respect
to the machine.
