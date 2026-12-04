# Grafana provisioning

Grafana uses the pinned Infinity datasource plugin to query the internal
Node-RED `GET /api/v1/snapshot` API. It does not access MySQL, Mobius, MQTT or
the bridge SQLite file directly. The API exposes only bridge-validated Machine
A telemetry and bridge-recorded security/audit rows. Broker authentication
failures are not present in this data contract and are not graphed as if they
were available.

Provisioning is mounted read-only from this directory. Grafana's named
`forgeguard_portable_grafana_data` volume retains Grafana state. Dashboard JSON
is provisioned as immutable configuration (`disableDeletion: true`). The host
port remains bound to loopback; Grafana is attached only to the internal app
network.

Panels cover temperature and vibration history, latest values, online status,
last-received time, security/rejected event history, detections (including
replay and validation classes when recorded), and bridge audit history. Empty
arrays remain empty; dashboards do not synthesize production readings.
