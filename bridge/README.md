# Machine A security and telemetry bridge

`telemetry_bridge.py` is the dedicated MQTT subscriber and Mobius writer in
the portable Compose deployment. It runs as the `telemetry_bridge` service;
local mTLS broker connectivity has been exercised. A successful broker
connection does not by itself prove that current physical telemetry has reached
Mobius. Check bridge logs, the SQLite outbox/read model, and the Node-RED
snapshot before claiming end-to-end acceptance.

## Responsibilities

1. Verify the broker certificate and hostname using a separate
   `telemetry-bridge` mTLS client certificate.
2. Subscribe only to `devices/machine-a/telemetry` at QoS 1.
3. Validate the broker-authorized topic, V4 `device_id`, exact JSON field set,
   value types, finite numbers, sensor measurement ranges, UTC timestamp age,
   and sequence/replay state.
4. Map the V4 `vibration_rms_m_s2` and `machine_status` fields to the
   oneM2M content fields `vibration` and `status` without changing firmware.
5. Forward accepted records as JSON ContentInstances to an already provisioned
   Mobius container and retain a local read model for replay protection and the
   loopback dashboard API.
6. Record rejected-message category and device identity without saving the raw
   payload.

The authenticated publisher certificate is not included in MQTT forwarded
messages. The bridge relies on Mosquitto's `use_identity_as_username` mapping
and the exact-topic ACL to establish that only certificate CN `machine-a` can
publish this topic; it independently verifies topic and payload identity.

## Measurement and replay policy

The default bounds use the physical sensor conversion limits visible in Machine
A V4: DS18B20 temperature from -55 to 125 °C and MPU6050 vibration RMS up to
the ±2 g, three-axis envelope implied by V4's `raw / 16384 * 9.80665`
conversion. These are sensor plausibility limits, not machine operating or
safety thresholds. Establish application-specific alarm thresholds with the
equipment owner before treating a high but physically representable value as
an incident.

Timestamps must be UTC and within 120 seconds behind or 30 seconds ahead of the
bridge clock. The bridge persists accepted `(timestamp, sequence)` state. A
newer timestamp with sequence 1 permits the reset that the current V4 firmware
performs after reboot; duplicate timestamps and sequence regressions are
rejected. This is not equivalent to a hardware-backed boot nonce, so TLS
identity, clock validity, and broker authorization remain required.

The local SQLite read model is restricted to owner-only file permissions,
retains telemetry for at most 30 days, and returns at most 720 readings to the
dashboard view. Security events are capped at 500 rows and 30 days. It does not
retain rejected payload bytes or personal data. MQTT uses a persistent session
and manual QoS acknowledgements: malformed/replayed messages are acknowledged
after event recording, while Mobius delivery failures remain unacknowledged so
the broker can redeliver them. Test duplicate handling against Mobius before
production because an ambiguous HTTP timeout can follow a successful write.

## Configuration

The process requires the following external settings. Values are placeholders;
do not put secrets in shell history or tracked files.

- `FORGEGUARD_MQTT_HOST`: `broker.forgeguard.local` (must match broker SAN)
- `FORGEGUARD_MQTT_PORT`: `8883`
- `FORGEGUARD_MQTT_CA_FILE`: CA certificate path
- `FORGEGUARD_MQTT_CERT_FILE`: bridge client certificate path
- `FORGEGUARD_MQTT_KEY_FILE`: bridge private key path
- `FORGEGUARD_BRIDGE_STATE_FILE`: protected persistent SQLite path
- `FORGEGUARD_MOBIUS_CIN_URL`: URL of the operator-created Machine A telemetry
  ContentInstance collection, reachable only on the backend network
- `FORGEGUARD_MOBIUS_ORIGIN_FILE`: protected oneM2M origin secret file

Install the pinned Paho dependency from the repository requirements in the
approved runtime image, then run `python3 bridge/telemetry_bridge.py`. The
bridge must not receive MySQL credentials or join the IoT subnet directly to
the database network. The intended deployment uses a dual-homed bridge with
strict egress: MQTT to the broker and oneM2M HTTP to Mobius on the private
backend network.

Mobius must already contain the Machine A AE/container and the origin file must
belong to a provisioned oneM2M identity. Use a dedicated bridge origin, never
Mobius `superUser`: Mobius source confirms the superuser origin bypasses ACP
checks. Provision the AE/container and an ACP policy for the bridge identity
before deployment, then verify the policy with positive and negative requests.
The bridge does not run migrations, create resources, or use the Mobius database
account. Delivery failure is recorded without exposing the origin value; verify
QoS redelivery and ContentInstance idempotency against the selected Mobius
version before production deployment.

## Tests and limitations

Run database-free tests with:

```sh
python3 -m unittest discover -s bridge -p 'test_*.py' -v
```

Tests exercise contract validation, identity/topic mismatch, finite values,
sensor bounds, timestamp freshness, error-status null values, replay handling,
safe security-event recording, and mocked Mobius failures. They do not connect
to a broker, Mobius, Node-RED, or an ESP32. The persistent dashboard API reads
the bridge state in SQLite read-only mode; MySQL credentials are never used by
the bridge or dashboard.
