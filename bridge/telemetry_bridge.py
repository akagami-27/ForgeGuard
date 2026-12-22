"""Validate Machine A MQTT telemetry and forward accepted records to Mobius.

The module keeps validation and persistence independent of Paho so its safety
rules can be tested without a broker, ESP32, or Mobius connection.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import json
import math
import os
from pathlib import Path
import sqlite3
import ssl
import threading
import time
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen
import hashlib


DEVICE_ID = "machine-a"
DEVICE_TYPE = "Physical Device"
TELEMETRY_TOPIC = "devices/machine-a/telemetry"
MAX_PAYLOAD_BYTES = 16_384
MAX_SEQUENCE = 4_294_967_295  # unsigned long on the ESP32
# V4 can publish only after Wi-Fi, NTP, and MQTT are ready, so its first
# delivered sequence may be greater than 1 after a reboot. Bound the reset
# window to avoid treating arbitrary sequence regressions as a new boot.
MAX_REBOOT_SEQUENCE = 1_000
TEMPERATURE_MIN_C = -55.0  # DS18B20 measurement limits used by Machine A V4
TEMPERATURE_MAX_C = 125.0
MPU6050_FULL_SCALE_G = 2.0  # V4 converts raw values with the reset-default ±2 g scale
VIBRATION_MAX_M_S2 = math.sqrt(3) * MPU6050_FULL_SCALE_G * 9.80665
DEFAULT_FRESHNESS_SECONDS = 120
DEFAULT_FUTURE_SKEW_SECONDS = 30
MAX_SECURITY_EVENTS = 500
MAX_PENDING_TELEMETRY = 10_000
SECURITY_EVENT_RETENTION = timedelta(days=30)
TELEMETRY_RETENTION = timedelta(days=30)


class TelemetryRejected(ValueError):
    """A telemetry record failed an explicit validation rule."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class BridgeResult:
    accepted: bool
    code: str
    detail: str


def _number(value: Any, field: str, lower: float, upper: float, allow_null: bool) -> float | None:
    if value is None and allow_null:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise TelemetryRejected("schema_invalid", f"{field} must be a number")
    converted = float(value)
    if not math.isfinite(converted):
        raise TelemetryRejected("schema_invalid", f"{field} must be finite")
    if not lower <= converted <= upper:
        raise TelemetryRejected("out_of_range", f"{field} is outside the sensor measurement range")
    return converted


def validate_telemetry(
    topic: str,
    payload: bytes | str,
    *,
    now: datetime | None = None,
    max_age: int = DEFAULT_FRESHNESS_SECONDS,
    future_skew: int = DEFAULT_FUTURE_SKEW_SECONDS,
) -> dict[str, Any]:
    """Validate the exact Machine A V4 wire format and map to bridge schema.

    The broker ACL must map the authenticated ``machine-a`` certificate CN to
    this exact topic. MQTT subscribers do not receive the publisher's TLS
    certificate identity in each message, so topic authorization is part of
    the bridge's trusted boundary.
    """
    if topic != TELEMETRY_TOPIC:
        raise TelemetryRejected("topic_mismatch", "message arrived on an unauthorized topic")
    raw = payload.encode("utf-8") if isinstance(payload, str) else payload
    if len(raw) > MAX_PAYLOAD_BYTES:
        raise TelemetryRejected("payload_too_large", "message exceeds the telemetry size limit")
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise TelemetryRejected("malformed_json", "message is not valid UTF-8 JSON") from None
    if not isinstance(data, dict):
        raise TelemetryRejected("schema_invalid", "telemetry must be a JSON object")

    required = {
        "device_id", "timestamp", "sequence", "temperature_c",
        "vibration_rms_m_s2", "machine_status",
    }
    if set(data) != required:
        raise TelemetryRejected("schema_invalid", "telemetry fields do not match the Machine A V4 contract")
    if data["device_id"] != DEVICE_ID:
        raise TelemetryRejected("identity_mismatch", "payload device identity does not match the authorized topic")
    sequence = data["sequence"]
    if isinstance(sequence, bool) or not isinstance(sequence, int) or not 0 <= sequence <= MAX_SEQUENCE:
        raise TelemetryRejected("schema_invalid", "sequence must be an unsigned 32-bit integer")

    timestamp_text = data["timestamp"]
    if not isinstance(timestamp_text, str):
        raise TelemetryRejected("schema_invalid", "timestamp must be an ISO-8601 UTC string")
    try:
        timestamp = datetime.fromisoformat(timestamp_text.replace("Z", "+00:00"))
    except ValueError:
        raise TelemetryRejected("schema_invalid", "timestamp must be an ISO-8601 UTC string") from None
    if timestamp.tzinfo is None or timestamp.utcoffset() != timedelta(0):
        raise TelemetryRejected("schema_invalid", "timestamp must include a UTC timezone")
    timestamp = timestamp.astimezone(timezone.utc)
    now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    if timestamp < now - timedelta(seconds=max_age):
        raise TelemetryRejected("stale_timestamp", "timestamp is older than the accepted freshness window")
    if timestamp > now + timedelta(seconds=future_skew):
        raise TelemetryRejected("future_timestamp", "timestamp is ahead of the bridge clock")

    status = data["machine_status"]
    if not isinstance(status, str) or status not in {"OK", "ERROR"}:
        raise TelemetryRejected("schema_invalid", "machine_status must be OK or ERROR")
    temperature = _number(data["temperature_c"], "temperature_c", TEMPERATURE_MIN_C, TEMPERATURE_MAX_C, True)
    vibration = _number(data["vibration_rms_m_s2"], "vibration_rms_m_s2", 0, VIBRATION_MAX_M_S2, True)
    if status == "OK" and (temperature is None or vibration is None):
        raise TelemetryRejected("schema_invalid", "OK status requires both sensor values")
    if status == "ERROR" and temperature is not None and vibration is not None:
        raise TelemetryRejected("schema_invalid", "ERROR status must identify at least one unavailable sensor")

    # The oneM2M payload uses the requested concise field names while preserving
    # the exact values from the unmodified V4 firmware contract.
    return {
        "device_id": DEVICE_ID,
        "timestamp": timestamp.isoformat(timespec="seconds").replace("+00:00", "Z"),
        "sequence": sequence,
        "temperature_c": temperature,
        "vibration": vibration,
        "status": status,
    }


class TelemetryStore:
    """Small local read model for replay state and bridge security events."""

    READ_ONLY_CONSUMER_GID = 1000

    def __init__(self, path: str | Path):
        self.path = Path(path)
        self.path.parent.mkdir(mode=0o2750, parents=True, exist_ok=True)
        if os.name == "posix":
            if self.path.parent.stat().st_gid != self.READ_ONLY_CONSUMER_GID:
                raise RuntimeError("Bridge state volume group must match the read-only consumer GID")
            os.chmod(self.path.parent, 0o2750)
            os.umask(0o027)
            if not self.path.exists():
                descriptor = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_RDWR, 0o640)
                os.close(descriptor)
            os.chmod(self.path, 0o640)
        self._lock = threading.RLock()
        with self._connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS accepted_telemetry (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    device_id TEXT NOT NULL,
                    timestamp TEXT NOT NULL,
                    sequence INTEGER NOT NULL,
                    temperature_c REAL,
                    vibration REAL,
                    status TEXT NOT NULL,
                    received_at TEXT NOT NULL,
                    is_mock INTEGER NOT NULL DEFAULT 0,
                    UNIQUE(device_id, timestamp, sequence)
                );
                CREATE INDEX IF NOT EXISTS accepted_telemetry_time
                    ON accepted_telemetry(device_id, timestamp);
                CREATE TABLE IF NOT EXISTS pending_telemetry (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    device_id TEXT NOT NULL,
                    timestamp TEXT NOT NULL,
                    sequence INTEGER NOT NULL,
                    temperature_c REAL,
                    vibration REAL,
                    status TEXT NOT NULL,
                    received_at TEXT NOT NULL,
                    is_mock INTEGER NOT NULL DEFAULT 0,
                    UNIQUE(device_id, timestamp, sequence)
                );
                CREATE TABLE IF NOT EXISTS sequence_state (
                    device_id TEXT PRIMARY KEY,
                    timestamp TEXT NOT NULL,
                    sequence INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS security_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    timestamp TEXT NOT NULL,
                    category TEXT NOT NULL,
                    severity TEXT NOT NULL,
                    message TEXT NOT NULL,
                    device_id TEXT NOT NULL,
                    is_mock INTEGER NOT NULL DEFAULT 0
                );
            """)
            # Additive migration for pre-existing bridge-owned SQLite state.
            # The default keeps all previously received records classified as
            # non-synthetic without rewriting their telemetry.
            for table in ("accepted_telemetry", "pending_telemetry", "security_events"):
                columns = {row["name"] for row in db.execute(f"PRAGMA table_info({table})")}
                if "is_mock" not in columns:
                    db.execute(f"ALTER TABLE {table} ADD COLUMN is_mock INTEGER NOT NULL DEFAULT 0")

    def _connect(self) -> sqlite3.Connection:
        db = sqlite3.connect(self.path, timeout=5, isolation_level="DEFERRED")
        db.row_factory = sqlite3.Row
        return db

    def checkpoint(self) -> tuple[datetime, int] | None:
        with self._lock, self._connect() as db:
            row = db.execute(
                "SELECT timestamp, sequence FROM accepted_telemetry "
                "WHERE device_id = ? ORDER BY id DESC LIMIT 1", (DEVICE_ID,)
            ).fetchone()
        if row is None:
            return None
        return datetime.fromisoformat(row["timestamp"].replace("Z", "+00:00")), int(row["sequence"])

    def enqueue(
        self,
        telemetry: dict[str, Any],
        received_at: datetime | None = None,
        *,
        allow_duplicate_delivery: bool = False,
    ) -> str:
        """Durably queue a validated record and reserve its sequence tuple."""
        received = _iso_utc(received_at or datetime.now(timezone.utc))
        timestamp = telemetry["timestamp"]
        sequence = telemetry["sequence"]
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            pending = db.execute(
                "SELECT temperature_c, vibration, status FROM pending_telemetry "
                "WHERE device_id = ? AND timestamp = ? AND sequence = ?",
                (DEVICE_ID, timestamp, sequence),
            ).fetchone()
            if pending:
                same_record = (
                    pending["temperature_c"], pending["vibration"], pending["status"]
                ) == (telemetry["temperature_c"], telemetry["vibration"], telemetry["status"])
                if same_record and allow_duplicate_delivery:
                    return "already_pending"
                raise TelemetryRejected("replay_detected", "telemetry tuple conflicts with a queued record")
            accepted = db.execute(
                "SELECT temperature_c, vibration, status FROM accepted_telemetry "
                "WHERE device_id = ? AND timestamp = ? AND sequence = ?",
                (DEVICE_ID, timestamp, sequence),
            ).fetchone()
            if accepted:
                same_record = (
                    accepted["temperature_c"], accepted["vibration"], accepted["status"]
                ) == (telemetry["temperature_c"], telemetry["vibration"], telemetry["status"])
                if same_record and allow_duplicate_delivery:
                    return "already_accepted"
                raise TelemetryRejected("replay_detected", "telemetry tuple conflicts with an accepted record")
            previous = db.execute(
                "SELECT timestamp, sequence FROM sequence_state WHERE device_id = ?", (DEVICE_ID,)
            ).fetchone()
            if previous:
                previous_timestamp = datetime.fromisoformat(previous["timestamp"].replace("Z", "+00:00"))
                new_timestamp = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
                previous_sequence = int(previous["sequence"])
                replay = new_timestamp < previous_timestamp
                replay = replay or (new_timestamp == previous_timestamp and sequence <= previous_sequence)
                # V4 begins its counter at 1 after reboot, but may not publish
                # until Wi-Fi, NTP, and MQTT are ready. Permit only a small
                # initial sequence window with a strictly newer UTC timestamp.
                reboot_reset = (
                    new_timestamp > previous_timestamp
                    and sequence < previous_sequence
                    and (
                        sequence == 1
                        or (
                            previous_sequence > MAX_REBOOT_SEQUENCE
                            and 1 <= sequence <= MAX_REBOOT_SEQUENCE
                        )
                    )
                )
                replay = replay or (new_timestamp > previous_timestamp and sequence < previous_sequence and not reboot_reset)
                if replay:
                    raise TelemetryRejected("replay_detected", "duplicate, stale, or regressing telemetry sequence")
            pending_count = int(db.execute("SELECT COUNT(*) FROM pending_telemetry").fetchone()[0])
            if pending_count >= MAX_PENDING_TELEMETRY:
                raise RuntimeError("Mobius outbox is full; MQTT delivery must remain unacknowledged")
            db.execute(
                "INSERT INTO pending_telemetry(device_id, timestamp, sequence, temperature_c, vibration, status, received_at, is_mock) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (DEVICE_ID, timestamp, sequence, telemetry["temperature_c"], telemetry["vibration"], telemetry["status"], received, int(telemetry.get("is_mock", False))),
            )
            db.execute(
                "INSERT INTO sequence_state(device_id, timestamp, sequence) VALUES (?, ?, ?) "
                "ON CONFLICT(device_id) DO UPDATE SET timestamp = excluded.timestamp, sequence = excluded.sequence",
                (DEVICE_ID, timestamp, sequence),
            )
        return "queued"

    def next_pending(self) -> dict[str, Any] | None:
        with self._lock, self._connect() as db:
            row = db.execute("SELECT * FROM pending_telemetry ORDER BY id LIMIT 1").fetchone()
        return dict(row) if row else None

    def mark_delivered(self, pending: dict[str, Any]) -> None:
        with self._lock, self._connect() as db:
            db.execute(
                "INSERT OR IGNORE INTO accepted_telemetry(device_id, timestamp, sequence, temperature_c, vibration, status, received_at, is_mock) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (pending["device_id"], pending["timestamp"], pending["sequence"], pending["temperature_c"],
                 pending["vibration"], pending["status"], pending["received_at"], int(pending.get("is_mock", False))),
            )
            db.execute("DELETE FROM pending_telemetry WHERE id = ?", (pending["id"],))
            cutoff = _iso_utc(datetime.now(timezone.utc) - TELEMETRY_RETENTION)
            db.execute("DELETE FROM accepted_telemetry WHERE timestamp < ?", (cutoff,))

    def pending_count(self) -> int:
        with self._lock, self._connect() as db:
            return int(db.execute("SELECT COUNT(*) FROM pending_telemetry").fetchone()[0])

    def record_rejection(self, category: str, message: str, received_at: datetime | None = None, *, is_mock: bool = False) -> None:
        stamp = _iso_utc(received_at or datetime.now(timezone.utc))
        with self._lock, self._connect() as db:
            db.execute(
                "INSERT INTO security_events(timestamp, category, severity, message, device_id, is_mock) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (stamp, category, "high" if category in {"replay_detected", "identity_mismatch", "topic_mismatch"} else "medium", message, DEVICE_ID, int(is_mock)),
            )
            db.execute("DELETE FROM security_events WHERE id NOT IN (SELECT id FROM security_events ORDER BY id DESC LIMIT ?)", (MAX_SECURITY_EVENTS,))
            db.execute("DELETE FROM security_events WHERE timestamp < ?", (_iso_utc(datetime.now(timezone.utc) - SECURITY_EVENT_RETENTION),))

    def accept(self, telemetry: dict[str, Any], received_at: datetime | None = None) -> None:
        received = _iso_utc(received_at or datetime.now(timezone.utc))
        with self._lock, self._connect() as db:
            db.execute(
                "INSERT INTO accepted_telemetry(device_id, timestamp, sequence, temperature_c, vibration, status, received_at, is_mock) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (telemetry["device_id"], telemetry["timestamp"], telemetry["sequence"],
                 telemetry["temperature_c"], telemetry["vibration"], telemetry["status"], received, int(telemetry.get("is_mock", False))),
            )
            cutoff = _iso_utc(datetime.now(timezone.utc) - TELEMETRY_RETENTION)
            db.execute("DELETE FROM accepted_telemetry WHERE timestamp < ?", (cutoff,))

    def latest(self) -> dict[str, Any] | None:
        with self._lock, self._connect() as db:
            row = db.execute(
                "SELECT * FROM accepted_telemetry WHERE device_id = ? ORDER BY id DESC LIMIT 1", (DEVICE_ID,)
            ).fetchone()
        return dict(row) if row else None

    def history(self, limit: int = 720) -> list[dict[str, Any]]:
        limit = min(max(int(limit), 1), 720)
        with self._lock, self._connect() as db:
            rows = db.execute(
                "SELECT timestamp, sequence, temperature_c, vibration, status, is_mock FROM accepted_telemetry "
                "WHERE device_id = ? ORDER BY id DESC LIMIT ?", (DEVICE_ID, limit)
            ).fetchall()
        return [dict(row) for row in reversed(rows)]

    def security_events(self, limit: int = 100) -> list[dict[str, Any]]:
        limit = min(max(int(limit), 1), MAX_SECURITY_EVENTS)
        with self._lock, self._connect() as db:
            rows = db.execute(
                "SELECT id, timestamp, category, severity, message, device_id, is_mock FROM security_events "
                "ORDER BY id DESC LIMIT ?", (limit,)
            ).fetchall()
        return [dict(row) for row in rows]


def _iso_utc(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def parse_mqtt_port(value: str) -> int:
    """Parse a TCP port without accepting signs, whitespace, or partial values."""
    if not isinstance(value, str) or not value.isascii() or not value.isdecimal():
        raise ValueError("MQTT port must be an integer from 1 to 65535")
    port = int(value, 10)
    if not 1 <= port <= 65535:
        raise ValueError("MQTT port must be an integer from 1 to 65535")
    return port


class MobiusWriter:
    """Create oneM2M ContentInstances in an operator-provisioned container."""

    def __init__(self, content_instances_url: str, origin_file: str | Path, timeout: float = 5):
        self.url = content_instances_url.rstrip("/")
        self.origin_file = Path(origin_file)
        self.timeout = timeout

    def write(self, telemetry: dict[str, Any]) -> None:
        try:
            origin = self.origin_file.read_text(encoding="utf-8").strip()
        except OSError:
            raise RuntimeError("Mobius origin secret is unavailable") from None
        if not origin:
            raise RuntimeError("Mobius origin secret is empty")
        content = json.dumps(telemetry, separators=(",", ":"), allow_nan=False)
        stamp = telemetry["timestamp"].replace("-", "").replace(":", "").replace("T", "").replace("Z", "")
        resource_name = f"ma-{stamp}-{telemetry['sequence']}"
        body = json.dumps({"m2m:cin": {"rn": resource_name, "con": content, "cnf": "application/json:1"}}, separators=(",", ":")).encode()
        request_id = hashlib.sha256((telemetry["device_id"] + telemetry["timestamp"] + str(telemetry["sequence"])).encode()).hexdigest()[:32]
        headers = {
            "Accept": "application/json",
            "Content-Type": "application/json;ty=4",
            "X-M2M-Origin": origin,
            "X-M2M-RI": "fg-" + request_id,
            "X-M2M-RVI": "2a",
        }
        request = Request(self.url, data=body, headers=headers, method="POST")
        try:
            with urlopen(request, timeout=self.timeout) as response:
                if response.status not in {200, 201}:
                    raise RuntimeError("Mobius rejected the ContentInstance")
                rsc = response.headers.get("X-M2M-RSC")
                if rsc and rsc != "2001":
                    raise RuntimeError("Mobius rejected the ContentInstance")
        except HTTPError as error:
            # A retry after a lost successful response collides on the stable
            # ContentInstance name. Verify the stored value before treating it
            # as a successful idempotent delivery.
            if error.code not in {409, 400}:
                raise RuntimeError("Mobius ContentInstance delivery failed") from None
            error.close()
            verify_headers = {key: value for key, value in headers.items() if key not in {"Content-Type"}}
            verify_request = Request(self.url + "/" + quote(resource_name, safe=""), headers=verify_headers, method="GET")
            try:
                with urlopen(verify_request, timeout=self.timeout) as response:
                    existing = json.loads(response.read().decode("utf-8"))
                content_instance = existing.get("m2m:cin", existing.get("m2m:rce", {}).get("m2m:cin", {}))
                if content_instance.get("con") != content:
                    raise RuntimeError("Mobius idempotency check returned different content")
            except (HTTPError, URLError, TimeoutError, OSError, ValueError):
                raise RuntimeError("Mobius ContentInstance delivery failed") from None
        except (URLError, TimeoutError, OSError):
            raise RuntimeError("Mobius ContentInstance delivery failed") from None


class TelemetryBridge:
    """Coordinate validation, replay checks, Mobius forwarding and event capture."""

    def __init__(self, store: TelemetryStore, writer: MobiusWriter, *, synthetic_mode: bool = False):
        self.store = store
        self.writer = writer
        self.synthetic_mode = synthetic_mode

    def handle_message(
        self,
        topic: str,
        payload: bytes,
        received_at: datetime | None = None,
        *,
        mqtt_duplicate: bool = False,
    ) -> BridgeResult:
        received_at = received_at or datetime.now(timezone.utc)
        try:
            telemetry = validate_telemetry(topic, payload, now=received_at)
            # The local-only test mode is set by the operator, never inferred
            # from device payload. It propagates an explicit synthetic marker
            # through SQLite and Mobius while production defaults to physical.
            telemetry["is_mock"] = self.synthetic_mode
        except TelemetryRejected as error:
            self.store.record_rejection(error.code, str(error), received_at, is_mock=self.synthetic_mode)
            return BridgeResult(False, error.code, str(error))

        try:
            disposition = self.store.enqueue(
                telemetry, received_at, allow_duplicate_delivery=mqtt_duplicate
            )
        except TelemetryRejected as error:
            self.store.record_rejection(error.code, str(error), received_at, is_mock=self.synthetic_mode)
            return BridgeResult(False, error.code, str(error))
        if disposition == "already_pending":
            return BridgeResult(True, "already_pending", "record is durably queued for Mobius delivery")
        if disposition == "already_accepted":
            return BridgeResult(True, "already_accepted", "record was previously delivered to Mobius")
        return BridgeResult(True, "queued", "validated telemetry durably queued")

    def flush_pending(self) -> bool:
        """Deliver queued records in order; leave the outbox intact on errors."""
        while pending := self.store.next_pending():
            telemetry = {
                "device_id": pending["device_id"],
                "timestamp": pending["timestamp"],
                "sequence": pending["sequence"],
                "temperature_c": pending["temperature_c"],
                "vibration": pending["vibration"],
                "status": pending["status"],
                "is_mock": bool(pending.get("is_mock", False)),
            }
            try:
                self.writer.write(telemetry)
                self.store.mark_delivered(pending)
            except Exception:
                return False
        return True


def process_mqtt_message(bridge: TelemetryBridge, client: Any, message: Any) -> None:
    """Acknowledge only after rejection recording or confirmed Mobius delivery.

    Valid messages are already durable in the local outbox when
    ``handle_message`` returns. If Mobius is unavailable, leave the QoS
    delivery unacknowledged so the broker can redeliver it after recovery.
    """
    try:
        result = bridge.handle_message(
            message.topic,
            bytes(message.payload),
            mqtt_duplicate=bool(getattr(message, "dup", False)),
        )
        if not result.accepted:
            client.ack(message.mid, message.qos)
            print("Telemetry rejected: " + result.code)
            return
        if not bridge.flush_pending():
            print("Mobius delivery is unavailable; validated telemetry remains in the protected outbox.")
            return
        client.ack(message.mid, message.qos)
    except Exception:
        print("Bridge state or Mobius delivery could not be confirmed; MQTT delivery remains unacknowledged.")


def run() -> int:
    """Start the configured mTLS subscriber. Requires provisioned certs and Mobius resources."""
    import paho.mqtt.client as mqtt

    host = os.environ.get("FORGEGUARD_MQTT_HOST", "broker.forgeguard.local")
    try:
        port = parse_mqtt_port(os.environ.get("FORGEGUARD_MQTT_PORT", "8883"))
    except ValueError:
        print("Bridge configuration is incomplete; FORGEGUARD_MQTT_PORT must be an integer from 1 to 65535.")
        return 2
    ca_file = Path(os.environ.get("FORGEGUARD_MQTT_CA_FILE", "~/ForgeGuard-secrets/ca/ca.crt")).expanduser()
    cert_file = Path(os.environ.get("FORGEGUARD_MQTT_CERT_FILE", "~/ForgeGuard-secrets/clients/telemetry-bridge.crt")).expanduser()
    key_file = Path(os.environ.get("FORGEGUARD_MQTT_KEY_FILE", "~/ForgeGuard-secrets/clients/telemetry-bridge.key")).expanduser()
    state_file = Path(os.environ.get("FORGEGUARD_BRIDGE_STATE_FILE", "~/ForgeGuard-data/bridge/state.sqlite3")).expanduser()
    mobius_url = os.environ.get("FORGEGUARD_MOBIUS_CIN_URL", "")
    origin_file = Path(os.environ.get("FORGEGUARD_MOBIUS_ORIGIN_FILE", "~/ForgeGuard-secrets/mobius_bridge_origin")).expanduser()
    if not mobius_url:
        print("Bridge configuration is incomplete; set a valid MQTT port and Mobius ContentInstance URL.")
        return 2
    telemetry_source = os.environ.get("FORGEGUARD_TELEMETRY_SOURCE", "physical")
    if telemetry_source not in {"physical", "synthetic"}:
        print("Bridge configuration is invalid; FORGEGUARD_TELEMETRY_SOURCE must be physical or synthetic.")
        return 2
    missing = [path for path in (ca_file, cert_file, key_file) if not path.is_file()]
    if missing:
        print("Bridge TLS certificate files are unavailable; provision the bridge CA, certificate, and key first.")
        return 2

    store = TelemetryStore(state_file)
    bridge = TelemetryBridge(
        store, MobiusWriter(mobius_url, origin_file), synthetic_mode=telemetry_source == "synthetic"
    )
    client = mqtt.Client(
        mqtt.CallbackAPIVersion.VERSION2,
        client_id="forgeguard-telemetry-bridge",
        clean_session=False,
        manual_ack=True,
    )
    client.tls_set(ca_certs=str(ca_file), certfile=str(cert_file), keyfile=str(key_file), tls_version=ssl.PROTOCOL_TLS_CLIENT)
    client.tls_insecure_set(False)  # Preserve broker hostname verification.

    def on_connect(_client, _userdata, _flags, reason_code, _properties):
        if reason_code.is_failure:
            print("MQTT TLS connection was rejected by the broker.")
            return
        _client.subscribe(TELEMETRY_TOPIC, qos=1)
        print("Telemetry bridge connected; subscribed to the Machine A topic.")
        if not bridge.flush_pending():
            print("Mobius delivery is unavailable; validated telemetry remains in the protected outbox.")

    def on_message(_client, _userdata, message):
        process_mqtt_message(bridge, _client, message)

    client.on_connect = on_connect
    client.on_message = on_message
    try:
        client.connect(host, port, keepalive=60)
        client.loop_start()
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        return 0
    except Exception:
        print("Telemetry bridge stopped because its MQTT connection failed.")
        return 1
    finally:
        client.loop_stop()
        if client.is_connected():
            client.disconnect()


if __name__ == "__main__":
    raise SystemExit(run())
