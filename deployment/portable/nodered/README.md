# ForgeGuard Node-RED snapshot API

Node-RED is a read-only projection layer. It does not subscribe to MQTT, ingest
telemetry, write to Mobius, or create a second ingestion path. The existing
security bridge remains the sole consumer of the authorized Machine A topic
and the sole writer of accepted telemetry and security events.

## Flow and endpoint

`flows.json` provides `GET /api/v1/snapshot`. The pinned Node-RED image installs
`better-sqlite3@11.10.0` at build time and exposes that installed module through
the read-only function context; the flow does not trigger runtime npm installs.
A Function node reads
`/var/lib/forgeguard/state.sqlite3` using `better-sqlite3` in `readonly` and
`fileMustExist` mode. It exposes accepted Machine A telemetry, 720 historical
records, bridge-recorded security events, detections, and audit projections in
the dashboard's normalized response format. A last receipt older than 15
seconds reports the physical device disconnected. Missing database/table/data
or read failures return HTTP 503 and an explicit unavailable state; the flow
does not turn an outage into synthetic live data.

The endpoint is reachable only on the internal Compose app network. There is
no published Node-RED port, editor, CORS access, or browser credential. The
flow file and settings are copied into the persistent `/data` volume on image
build; preserve that volume during normal upgrades.

## Dashboard configuration

Set the dashboard container's `FORGEGUARD_NODE_RED_SNAPSHOT_URL` to
`http://nodered:1880/api/v1/snapshot`. The API adapter validates the returned
schema, Machine A identity, physical-device label, timestamp, sequence and
sensor ranges before marking a response verified. Do not set this URL until
the Node-RED service is started and its route returns a valid snapshot. The
existing bridge SQLite read-only provider remains the fallback integration
seam when the URL is unset.

## Validation and troubleshooting

Run `python3 deployment/portable/nodered/validate_flow.py` for offline flow
structure checks. At deployment, verify `/api/v1/snapshot` from the private
Compose network and then verify the dashboard API. A 503 indicates no accepted
bridge reading exists yet or the projection cannot be read. Check bridge
health, the shared read-only volume mount, and Node-RED logs; never repair the
projection by writing to the bridge database. A stale reading remains visible
as historical data but has `DISCONNECTED` status.

The same flow provides `GET /healthz`, which returns a small fixed readiness
response only after the ForgeGuard flow has been deployed. Compose probes this
route with the Node.js runtime bundled in the pinned Node-RED image. This
checks the application route rather than merely checking that a process or TCP
socket exists. It does not assert that telemetry exists; the separate snapshot
endpoint may return 503 until a valid bridge record is available.

For local pipeline demonstrations only, an operator may start an isolated
bridge with `FORGEGUARD_TELEMETRY_SOURCE=synthetic` and a disposable state
directory. The bridge marks those records and security events as synthetic in
SQLite and Mobius; Node-RED verifies and preserves that label, and the dashboard
shows “Synthetic pipeline test data.” The default is `physical`. Never enable
synthetic mode against the deployment state volume or describe its readings as
physical sensor measurements.
