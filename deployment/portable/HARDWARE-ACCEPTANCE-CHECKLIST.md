# ForgeGuard Machine A hardware acceptance and evidence checklist

Use this checklist only at the friend's Windows 11 deployment site, after the
software-only and container integration checks are recorded. Machine A is the
only production device: one ESP32, one MPU6050, and one DS18B20. The Python
simulator is lab-only and must not be used to claim physical-device acceptance.

## Test classification

Every test record must use exactly one primary classification:

- **LOCAL SOFTWARE TEST** — source-level or unit/integration tests run by the
  developer without a running deployment stack or physical hardware.
- **CONTAINER INTEGRATION TEST** — developer-side test using disposable/local
  Docker containers. Record image tags and whether the containers were
  disposable; do not call this remote hardware acceptance.
- **REMOTE HARDWARE TEST** — test the friend performs on the Windows laptop,
  home Wi-Fi, ESP32, and sensors. Record the date, tester, device identity,
  and evidence supplied by the friend.
- **FINAL END-TO-END TEST** — demonstrated at the friend's location from the
  physical sensors through mTLS Mosquitto, bridge validation, Mobius, Node-RED,
  dashboard, and (where applicable) Grafana.

For each item record `PASS`, `FAIL`, `NOT RUN`, or `BLOCKED`, plus timestamp,
classification, tester, software/firmware version, and evidence filename.
Never mark a remote or end-to-end item complete from a local simulation.

## Before visiting or connecting hardware

- [ ] Friend's Windows 11 version and Docker Desktop/WSL2 prerequisites checked.
- [ ] Repository copied to the WSL Linux filesystem; no CA private key,
      passphrase, MySQL secrets, or Mobius administrator credential transferred.
- [ ] Local software tests and container integration checks recorded separately.
- [ ] Friend confirms the home Wi-Fi is trusted and uses the Windows `Private`
      profile; no router port forwarding is configured.
- [ ] Laptop DHCP reservation or private DNS name confirmed and recorded.
- [ ] Broker certificate SAN matches the exact endpoint the ESP32 will use and
      also includes `DNS:mosquitto` for internal bridge access.
- [ ] Broker certificate chain, serverAuth EKU, validity, and key match
      independently verified by the CA operator.
- [ ] Broker and bridge private keys installed from the protected deployment
      package; Machine A client key/certificate delivered separately over an
      approved secure channel.
- [ ] CA private key and CA passphrase remain exclusively with the trusted CA
      operator. The friend receives only the public CA certificate.
- [ ] Bridge uses the dedicated `telemetry-bridge` MQTT identity and a
      least-privilege Mobius originator/ACP; it does not use Mobius `superUser`.
- [ ] Windows Firewall has a TCP 8883 allow rule restricted to the Private
      profile and local subnet; no public rule or router forwarding exists.
- [ ] `forgeguard.sh setup`, `start`, `status`, and `logs` behavior reviewed;
      dashboard and Grafana are loopback-only.

## Physical setup and Machine A V4

- [ ] ESP32 board model and pinout positively identified before selecting the
      Arduino board profile.
- [ ] Power disconnected while wiring.
- [ ] MPU6050 SDA/SCL connected to GPIO 21/22, address `0x68`; common ground
      verified.
- [ ] DS18B20 data connected to GPIO 4; required pull-up present if the sensor
      board does not include one; sensor power is within its board rating.
- [ ] Machine A V4 local secrets header contains only the device's Wi-Fi
      settings, verified broker endpoint, public CA certificate, and the
      `machine-a` client certificate/private key. Protect the header and build
      output; do not put them in Git, screenshots, serial transcripts, or chat.
- [ ] Arduino IDE has the ESP32 core, OneWire, DallasTemperature, and
      ArduinoMqttClient dependencies from the approved source.
- [ ] Open `firmware/machine-a/ForgeGuard_Machine_A_V4.ino`; select the board
      matching the actual module and the correct serial port; compile first.
- [ ] Review compiler output and selected board/port. Upload only after the
      hardware owner explicitly authorizes flashing.
- [ ] Capture serial output showing sensor status, UTC timestamp readiness,
      incrementing sequence, and publish result. Confirm it contains no
      credentials or key material.

Do not edit or flash Machine A V3. The V4 client identity is unique to Machine
A; do not use `sensor01`, `sensor02`, or the bridge identity.

## Acceptance matrix

| Check | Classification | Expected evidence |
|---|---|---|
| ESP32 joins the intended private Wi-Fi | REMOTE HARDWARE TEST | Redacted serial status; do not include Wi-Fi password |
| Broker endpoint resolves/reaches TCP 8883 from the LAN | REMOTE HARDWARE TEST | Endpoint, time, and result; no public scan required |
| Valid broker certificate and Machine A client certificate complete mTLS | REMOTE HARDWARE TEST | Broker/client identity and successful connection result; no private key |
| Missing/invalid client certificate is rejected | REMOTE HARDWARE TEST | Sanitized broker/client error result |
| Machine A publishes only to `devices/machine-a/telemetry` | REMOTE HARDWARE TEST | ACL allow result for its topic and deny result for an unrelated topic |
| MQTT subscription authorization returns Not Authorized for Machine A, cross-device, and wildcard filters; bridge exact telemetry filter is allowed | REMOTE HARDWARE TEST | Sanitized MQTTv5 SUBACK reason codes; confirm no unauthorized telemetry is delivered |
| Temperature and vibration values are plausible and units are correct | REMOTE HARDWARE TEST | Timestamped serial sample and corresponding verified dashboard/bridge record |
| Sequence increases and timestamps are UTC/fresh | REMOTE HARDWARE TEST | Short redacted sample series with increasing sequence values |
| Bridge validates identity, topic, schema, range, freshness, and sequence | FINAL END-TO-END TEST | Bridge event/record IDs and matching accepted telemetry; no credential values |
| Mobius stores and returns accepted telemetry | FINAL END-TO-END TEST | Resource path/IDs and retrieved values, with no auth header |
| Node-RED snapshot and dashboard show verified Machine A data | FINAL END-TO-END TEST | Timestamped screenshot/API evidence identifying verified data source |
| Grafana displays provisioned Machine A data, if supported by verified data | FINAL END-TO-END TEST | Dashboard screenshot and query time range; unavailable metrics stay marked unavailable |
| Rejected payload/replay/security event is recorded when safely tested | FINAL END-TO-END TEST | Sanitized event record and cleanup result; do not generate disruptive traffic |
| Restart recovery preserves telemetry and service state | FINAL END-TO-END TEST | Before/after service status and retrieved record IDs; no volume reset |

## Evidence handling

- [ ] Record classification, result, tester, local time with timezone and UTC
      timestamp, firmware version, broker certificate fingerprint, and
      software image versions.
- [ ] Save wiring and board photos only after checking that no Wi-Fi password,
      QR credential, private-key file, or unrelated personal information is
      visible.
- [ ] Save sanitized serial, bridge, broker, Mobius, Node-RED, and dashboard
      evidence as needed. Remove access tokens, authorization headers, secret
      values, private keys, and sensitive environment output.
- [ ] Keep raw logs and device key material in protected storage outside Git.
      Commit only reviewed, redacted coursework evidence if separately approved.
- [ ] Record failures and retries; do not alter evidence to imply a pass.
- [ ] Record cleanup of any test AE/container/content resources and confirm
      only the intended test resources were removed.
- [ ] Provide the developer reviewed results and redacted evidence; remote
      results remain `NOT VERIFIED` until those materials are supplied.

## Sign-off

| Role | Name/identifier | Date/time and timezone | Result/notes |
|---|---|---|---|
| Friend / hardware operator |  |  |  |
| Developer / software operator |  |  |  |
| CA operator (certificate checks) |  |  |  |

