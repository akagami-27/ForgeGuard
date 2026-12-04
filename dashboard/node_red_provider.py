"""Server-side, verified snapshot adapter for the future Node-RED API."""

import json
from datetime import datetime, timedelta
from math import isfinite, sqrt
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


MAX_RESPONSE_BYTES = 1_000_000
HISTORY_FIELDS = {"timestamp", "sequence", "temperature_c", "vibration_rms_m_s2", "machine_status"}
MAX_HISTORY_RECORDS = 720
MAX_SEQUENCE = 4_294_967_295
TEMPERATURE_RANGE_C = (-55.0, 125.0)
VIBRATION_MAX_M_S2 = sqrt(3) * 2.0 * 9.80665


def validate_node_red_snapshot(value):
    if not isinstance(value, dict):
        raise ValueError("Node-RED returned an invalid snapshot.")
    source = value.get("source")
    is_mock = value.get("is_mock") is True
    verified = value.get("verified") is True
    if not verified or not ((source == "live" and value.get("is_mock") is False) or (source == "synthetic" and is_mock)):
        raise ValueError("Node-RED snapshot must identify verified live or explicitly synthetic pipeline data.")
    devices = value.get("devices")
    if not isinstance(devices, list) or len(devices) != 1:
        raise ValueError("Node-RED snapshot must contain only physical Machine A.")
    device = devices[0]
    expected_type = "synthetic" if is_mock else "physical"
    if device.get("device_id") != "machine-a" or device.get("device_type") != expected_type or device.get("is_mock") is not is_mock:
        raise ValueError("Node-RED returned an unregistered or incorrectly labelled device source.")
    if not all(isinstance(device.get(field), str) and device[field] for field in ("name", "firmware", "connectivity", "sensor_status", "last_seen")):
        raise ValueError("Node-RED Machine A device metadata is incomplete.")
    if device["name"] != "Machine A" or device["firmware"] != "ForgeGuard Machine A V4":
        raise ValueError("Node-RED Machine A identity metadata does not match the registered device.")
    if device["connectivity"] not in {"CONNECTED", "DISCONNECTED", "STALE"} or device["sensor_status"] not in {"OK", "ERROR"}:
        raise ValueError("Node-RED Machine A status is invalid.")
    _require_utc_timestamp(device["last_seen"])
    latest = device.get("latest")
    if not isinstance(latest, dict):
        raise ValueError("Node-RED Machine A record has no latest telemetry.")
    if not HISTORY_FIELDS.issubset(latest):
        raise ValueError("Node-RED Machine A telemetry does not match the V4 schema.")
    history = device.get("history")
    if not isinstance(history, list) or not history or len(history) > MAX_HISTORY_RECORDS:
        raise ValueError("Node-RED Machine A history is missing.")
    _require_utc_timestamp(value.get("generated_at"))
    for record in [latest, *history]:
        if not isinstance(record, dict) or not HISTORY_FIELDS.issubset(record):
            raise ValueError("Node-RED history does not match the Machine A V4 schema.")
        if isinstance(record["sequence"], bool) or not isinstance(record["sequence"], int) or not 0 <= record["sequence"] <= MAX_SEQUENCE:
            raise ValueError("Node-RED sequence value is invalid.")
        _require_utc_timestamp(record["timestamp"])
        for field in ("temperature_c", "vibration_rms_m_s2"):
            number = record[field]
            if number is not None and (isinstance(number, bool) or not isinstance(number, (int, float)) or not isfinite(number)):
                raise ValueError("Node-RED telemetry contains an invalid numeric value.")
        temperature = record["temperature_c"]
        vibration = record["vibration_rms_m_s2"]
        if temperature is not None and not TEMPERATURE_RANGE_C[0] <= temperature <= TEMPERATURE_RANGE_C[1]:
            raise ValueError("Node-RED temperature is outside the Machine A sensor range.")
        if vibration is not None and not 0 <= vibration <= VIBRATION_MAX_M_S2:
            raise ValueError("Node-RED vibration is outside the Machine A sensor range.")
        if record["machine_status"] not in {"OK", "ERROR"}:
            raise ValueError("Node-RED sensor status is invalid.")
        if record.get("is_mock") is not is_mock:
            raise ValueError("Node-RED history source labels are inconsistent.")
        if record["machine_status"] == "OK" and (temperature is None or vibration is None):
            raise ValueError("Node-RED OK status requires both sensor values.")
        if record["machine_status"] == "ERROR" and temperature is not None and vibration is not None:
            raise ValueError("Node-RED error status must identify an unavailable sensor.")
    if latest != history[-1]:
        raise ValueError("Node-RED latest telemetry must match the final history record.")
    if latest["machine_status"] != device["sensor_status"]:
        raise ValueError("Node-RED sensor status must match the latest telemetry.")
    for collection in ("security_events", "detections", "audit_events"):
        records = value.get(collection)
        if not isinstance(records, list) or any(not isinstance(record, dict) or not isinstance(record.get("is_mock"), bool) for record in records):
            raise ValueError("Node-RED security and audit records must identify whether they are synthetic.")
    if any(record.get("device_id") != "machine-a" for collection in ("security_events", "detections") for record in value[collection]):
        raise ValueError("Node-RED security records must belong to physical Machine A.")
    if any(record.get("actor") not in {"machine-a", "system"} for record in value["audit_events"]):
        raise ValueError("Node-RED audit records contain an unregistered actor.")
    system = value.get("system")
    if not isinstance(system, dict) or not isinstance(system.get("pipeline"), str) or not isinstance(system.get("services"), list):
        raise ValueError("Node-RED system status is incomplete.")
    analytics = value.get("analytics")
    if not isinstance(analytics, dict) or not isinstance(analytics.get("incident_count"), int):
        raise ValueError("Node-RED analytics summary is incomplete.")
    return value


def _require_utc_timestamp(value):
    if not isinstance(value, str):
        raise ValueError("Node-RED timestamp is invalid.")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise ValueError("Node-RED timestamp is invalid.") from None
    if parsed.tzinfo is None or parsed.utcoffset() != timedelta(0):
        raise ValueError("Node-RED timestamp must include UTC timezone.")


def fetch_node_red_snapshot(url: str, token_file: str | None = None, timeout: float = 3.0):
    parts = urlsplit(url)
    if parts.scheme not in {"http", "https"} or not parts.hostname or parts.username or parts.password or parts.fragment:
        raise ValueError("Node-RED snapshot URL is invalid.")
    if parts.scheme != "https" and parts.hostname not in {"localhost", "127.0.0.1", "::1", "nodered"}:
        raise ValueError("Non-local Node-RED endpoints must use HTTPS.")
    headers = {"Accept": "application/json"}
    if token_file:
        try:
            token = Path(token_file).read_text(encoding="utf-8").strip()
        except OSError:
            raise ValueError("Node-RED API token is unavailable.") from None
        if not token:
            raise ValueError("Node-RED API token is empty.")
        headers["Authorization"] = "Bearer " + token
    request = Request(url, headers=headers, method="GET")
    try:
        with urlopen(request, timeout=timeout) as response:
            body = response.read(MAX_RESPONSE_BYTES + 1)
    except (HTTPError, URLError, TimeoutError, OSError):
        raise ValueError("Node-RED snapshot API is unavailable.") from None
    if len(body) > MAX_RESPONSE_BYTES:
        raise ValueError("Node-RED snapshot exceeds the response size limit.")
    try:
        value = json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise ValueError("Node-RED returned invalid JSON.") from None
    return validate_node_red_snapshot(value)
