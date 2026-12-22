# ForgeGuard dashboard preview

The dashboard is a dependency-free HTML/CSS/JavaScript interface with a small
Python standard-library API. The production device model is Machine A only:
one physical ESP32 with MPU6050 and DS18B20 sensors running Machine A V4.
Machine B and the existing Python simulator are lab/coursework material and do
not appear in the production dashboard. The dashboard never reads MySQL or
connects to MQTT directly.

## Run locally

From the repository root:

```sh
python3 dashboard/server.py
```

Open `http://127.0.0.1:8765`. The server binds to loopback only. Set
`FORGEGUARD_DASHBOARD_PORT` to choose another valid local port. It refuses a
non-loopback bind. The API is read-only, same-origin, checks the Host header,
sets restrictive browser security headers, and has no CORS allowance. Do not
expose this development server to a network. Remote use requires a reviewed
TLS reverse proxy with user authentication, authorization, and rate limits.

The portable container image uses the explicit
`FORGEGUARD_DASHBOARD_CONTAINER_BIND=1` opt-in to listen on its container
interface. Its Compose port is still published only on host loopback, and the
API Host allow-list remains `127.0.0.1`/`localhost`; do not publish it on the
private LAN.

## Data source and live integration

Unless a Node-RED URL or bridge state path is configured,
`dashboard/mock_data.py` provides a single synthetic Machine A fallback. Every
fallback response has `source: "mock"` and
`is_mock: true`; the persistent banner states that values and security events
are synthetic, and device status says `NOT CONNECTED`. No mock value is called
a physical sensor measurement.

The intended server-side integration is a configured Node-RED snapshot URL via
`FORGEGUARD_NODE_RED_SNAPSHOT_URL`, with an optional bearer token supplied by
`FORGEGUARD_NODE_RED_TOKEN_FILE`. The API validates that Node-RED returns one
physical `machine-a`, V4-shaped readings, and only explicitly non-mock security
and audit records. It also validates UTC timestamps, sequence bounds, sensor
measurement ranges, status/value consistency, and history/latest agreement.
HTTPS is required for non-local URLs. A bridge SQLite
read-only provider (`FORGEGUARD_BRIDGE_STATE_FILE`) is available as an interim
integration seam before Node-RED is deployed. Both providers return live data
only with `source: "live"`, `is_mock: false`, and `verified: true`. A configured
provider outage returns an API error; it does not silently replace an outage
with synthetic values. The browser has no bridge, broker, Mobius, or database
credentials.

The frontend accepts a future live response only when the API explicitly sends
`source: "live"`, `is_mock: false`, and `verified: true`. A live provider must
also return validated normalized records; the UI never changes the provider's
data into a mock or live label by inference.

MySQL 8.4.13 and Mobius 3.0.1 are deployed on the internal
`forgeguard_mysql_backend` network; MySQL has no published host port. The
portable Compose stack includes Mosquitto, the telemetry bridge, Node-RED,
Grafana, and the dashboard. The dashboard API is published only on host
loopback. A live/verified API response means the source contract was validated;
it does not guarantee that the latest telemetry is fresh. The dashboard and
Node-RED expose stale readings as disconnected rather than treating old data as
current. Check the last-received timestamp and pipeline status before claiming
physical end-to-end acceptance.

The dashboard's normalized Machine A record has `device_id`, UTC `timestamp`,
`sequence`, `temperature_c`, `vibration_rms_m_s2`, and `machine_status`,
matching the unchanged V4 wire contract. The bridge maps the final two values
to the oneM2M content keys `vibration` and `status`. Preserved lab simulator and
sensor test-client payloads are not production telemetry sources.

The intended final path is Machine A → secure Mosquitto → validation bridge →
Mobius → Node-RED → Dashboard API. Node-RED's read-only snapshot flow and
Grafana datasource/dashboard provisioning are configured in source, but those
services are not running or runtime-verified on this development laptop. The
portable Compose configuration supplies Grafana health and browser URLs to the
dashboard API; a health response is still required before dashboard links are
shown. Keep secrets outside the browser and repository. When integrations are
unavailable, the UI reports their status and does not present synthetic values
or events as live.

## Pages and interactions

The application has nine URL routes: Overview, Machine Monitoring, Live
Telemetry, Security Monitoring, Attack Detection, Audit Logs, Analytics &
Reports, Grafana Monitoring, and System Settings. Navigation works on desktop
and mobile. Charts are accessible inline SVGs; telemetry ranges and devices
can be selected; audit/security/detection tables can be searched; analytics
exports the current mock range to CSV. Settings toggles change browser-local
display preferences only and never claim to change a device or service.

## Tests

Run from the repository root:

```sh
python3 -m unittest discover -s dashboard -p 'test_*.py' -v
node dashboard/test_frontend.cjs
```

The tests exercise API source labels, normalized mock schema, all nine route
shell responses, static chart/filter/responsive assets, read-only behavior,
loopback Host validation, and absence of database configuration in browser
assets. The Node smoke test exercises all nine route renderers, delegated
sidebar navigation, SVG chart output, audit filtering, report export control,
and API-error rendering. These tests do not prove a live Mobius, MQTT,
Node-RED, or Grafana integration.
