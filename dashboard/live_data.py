"""Read the bridge's local telemetry projection without creating database objects."""

from datetime import datetime, timedelta, timezone
import sqlite3
from pathlib import Path


DEVICE_ID = "machine-a"
DEVICE_TYPE = "physical"
RECENT_SECONDS = 15


def build_live_snapshot(path: str | Path, now: datetime | None = None):
    """Return a verified single-device snapshot, or None before first telemetry.

    The connection uses SQLite read-only mode. Normal dashboard requests never
    create tables or alter bridge state.
    """
    db_path = Path(path).resolve()
    db = sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True, timeout=2)
    db.row_factory = sqlite3.Row
    try:
        latest = db.execute(
            "SELECT * FROM accepted_telemetry WHERE device_id = ? ORDER BY id DESC LIMIT 1",
            (DEVICE_ID,),
        ).fetchone()
        if latest is None:
            return None
        history_rows = db.execute(
            "SELECT timestamp, sequence, temperature_c, vibration, status, is_mock "
            "FROM accepted_telemetry WHERE device_id = ? ORDER BY id DESC LIMIT 720",
            (DEVICE_ID,),
        ).fetchall()
        event_rows = db.execute(
            "SELECT id, timestamp, category, severity, message, device_id, is_mock "
            "FROM security_events ORDER BY id DESC LIMIT 100"
        ).fetchall()
    finally:
        db.close()

    now = now or datetime.now(timezone.utc)
    last_received = _parse_utc(latest["received_at"])
    connected = now.astimezone(timezone.utc) - last_received <= timedelta(seconds=RECENT_SECONDS)
    history = [_history_record(row) for row in reversed(history_rows)]
    latest_record = _history_record(latest)
    events = [_security_event(row) for row in event_rows]
    detections = [
        {
            "id": event["id"].replace("SEC", "DET"),
            "timestamp": event["timestamp"],
            "classification": _classification(event["category"]),
            "description": event["message"],
            "severity": event["severity"],
            "device_id": event["device_id"],
            "incident_status": "rejected",
            "is_mock": event["is_mock"],
        }
        for event in events
        if event["category"] in {"replay_detected", "out_of_range", "malformed_json", "identity_mismatch", "topic_mismatch", "stale_timestamp"}
    ]
    audit_events = [
        {
            "id": event["id"].replace("SEC", "AUD"),
            "timestamp": event["timestamp"],
            "event_type": event["category"],
            "description": event["message"],
            "actor": event["device_id"],
            "result": "REJECTED",
            "is_mock": event["is_mock"],
        }
        for event in events
    ]
    valid_temperatures = [row["temperature_c"] for row in history if row["temperature_c"] is not None]
    valid_vibrations = [row["vibration_rms_m_s2"] for row in history if row["vibration_rms_m_s2"] is not None]
    is_mock = bool(latest["is_mock"])
    return {
        "source": "synthetic" if is_mock else "live",
        "is_mock": is_mock,
        "verified": True,
        "generated_at": _iso_utc(now),
        "notice": "Verified records received through the Machine A security bridge.",
        "system": {
            "mode": "SYNTHETIC TEST" if is_mock else "LIVE",
            "pipeline": "connected" if connected else "not_connected",
            "pipeline_label": "Recent validated telemetry received" if connected else "No recent telemetry received",
            "mqtt_status": "TELEMETRY RECEIVED" if connected else "NO RECENT TELEMETRY",
            "services": [
                {"name": "MQTT Security Bridge", "state": "receiving" if connected else "waiting for telemetry", "source": "verified bridge state"},
                {"name": "Mobius CSE", "state": "ContentInstances stored", "source": "bridge delivery record"},
                {"name": "Node-RED", "state": "not configured", "source": "deployment inspection"},
                {"name": "Grafana", "state": "not configured", "source": "deployment inspection"},
            ],
        },
        "devices": [{
            "device_id": DEVICE_ID,
            "device_type": "synthetic" if is_mock else DEVICE_TYPE,
            "name": "Machine A",
            "firmware": "ForgeGuard Machine A V4",
            "connectivity": "CONNECTED" if connected else "DISCONNECTED",
            "sensor_status": latest_record["machine_status"],
            "last_seen": latest["received_at"],
            "latest": latest_record,
            "history": history,
            "is_mock": is_mock,
        }],
        "security_events": events,
        "detections": detections,
        "audit_events": audit_events,
        "analytics": {
            "availability_percent": None,
            "mean_temperature_c": sum(valid_temperatures) / len(valid_temperatures) if valid_temperatures else None,
            "mean_vibration_rms_m_s2": sum(valid_vibrations) / len(valid_vibrations) if valid_vibrations else None,
            "incident_count": len(events),
            "retention_days": 30,
        },
        "grafana": {"configured": False, "url": None, "source": "unavailable"},
        "settings": {
            "device_configuration": "read-only physical Machine A profile",
            "monitoring_configuration": "verified bridge telemetry",
            "security_configuration": "mTLS and topic ACL status require broker monitoring",
            "retention_days": 30,
            "system_information": "ForgeGuard telemetry bridge",
        },
    }


def _history_record(row):
    return {
        "timestamp": row["timestamp"],
        "sequence": row["sequence"],
        "temperature_c": row["temperature_c"],
        "vibration_rms_m_s2": row["vibration"] if "vibration" in row.keys() else row["vibration_rms_m_s2"],
        "machine_status": row["status"] if "status" in row.keys() else row["machine_status"],
        "is_mock": bool(row["is_mock"]) if "is_mock" in row.keys() else False,
    }


def _security_event(row):
    return {
        "id": f"BRIDGE-SEC-{row['id']:06d}",
        "timestamp": row["timestamp"],
        "category": row["category"],
        "message": row["message"],
        "severity": row["severity"],
        "device_id": row["device_id"],
        "status": "REJECTED",
            "is_mock": bool(row["is_mock"]),
    }


def _classification(category):
    return {
        "replay_detected": "Replay attempt",
        "out_of_range": "Out-of-range telemetry",
        "malformed_json": "Malformed telemetry",
        "identity_mismatch": "Identity mismatch",
        "topic_mismatch": "Unauthorized topic",
        "stale_timestamp": "Stale telemetry",
    }.get(category, "Rejected telemetry")


def _parse_utc(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)


def _iso_utc(value):
    return value.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
