"""Clearly synthetic ForgeGuard dashboard data; no device or DB access."""

from datetime import datetime, timedelta, timezone
import math


def build_snapshot():
    now = datetime.now(timezone.utc).replace(microsecond=0)
    devices = [
        _device(
            now,
            device_id="machine-a",
            name="Machine A",
            device_type="physical",
            firmware="ForgeGuard Machine A V4",
            temp_base=48.0,
            vibration_base=2.0,
            sequence_base=8400,
            phase=0.2,
        ),
    ]

    return {
        "source": "mock",
        "is_mock": True,
        "generated_at": _iso(now),
        "notice": "DEMO DATA — synthetic values and scenarios, not live telemetry or incidents.",
        "system": {
            "mode": "DEMO",
            "pipeline": "not_connected",
            "pipeline_label": "Live telemetry pipeline not connected",
            "services": [
                {"name": "MySQL", "state": "not queried", "source": "deployment inspection"},
                {"name": "Mobius CSE", "state": "not queried", "source": "deployment inspection"},
                {"name": "MQTT Security Bridge", "state": "not configured", "source": "deployment inspection"},
                {"name": "Node-RED", "state": "not configured", "source": "deployment inspection"},
                {"name": "Grafana", "state": "not configured", "source": "deployment inspection"},
            ],
        },
        "devices": devices,
        "security_events": _security_events(now),
        "detections": _detections(now),
        "audit_events": _audit_events(now),
        "analytics": {
            "availability_percent": 98.7,
            "availability_is_mock": True,
            "incident_count": 3,
            "incident_count_is_mock": True,
            "retention_days": None,
        },
        "grafana": {"configured": False, "url": None, "source": "unavailable"},
        "settings": {
            "device_configuration": "not connected",
            "monitoring_configuration": "demo defaults",
            "security_configuration": "not verified by dashboard API",
            "retention_days": None,
            "system_information": "mock dashboard provider",
        },
    }


def _device(now, device_id, name, device_type, firmware, temp_base, vibration_base, sequence_base, phase):
    history = []
    for point in range(720):
        at = now - timedelta(hours=719 - point)
        temperature = round(
            temp_base + math.sin(point / 12.0 + phase) * 1.1 + math.sin(point / 4.7) * 0.25,
            2,
        )
        vibration = round(
            vibration_base + math.sin(point / 8.5 + phase) * 0.18 + math.sin(point / 3.6) * 0.07,
            3,
        )
        history.append(
            {
                "timestamp": _iso(at),
                "sequence": sequence_base + point,
                "temperature_c": temperature,
                "vibration_rms_m_s2": vibration,
                "machine_status": "OK",
            }
        )
    latest = history[-1]
    return {
        "device_id": device_id,
        "name": name,
        "device_type": device_type,
        "firmware": firmware,
        "connectivity": "NOT CONNECTED",
        "sensor_status": "No live sensor state",
        "last_seen": latest["timestamp"],
        "latest": latest,
        "history": history,
        "is_mock": True,
    }


def _security_events(now):
    items = [
        ("certificate_check", "Certificate validation scenario", "info", "machine-a"),
        ("authentication_failure", "Authentication failure scenario", "medium", "machine-a"),
        ("replay", "Replay detection scenario", "high", "machine-a"),
        ("unauthorized_topic", "Unauthorized topic scenario", "critical", "machine-a"),
        ("malformed_payload", "Malformed telemetry scenario", "medium", "machine-a"),
    ]
    return [
        {
            "id": f"MOCK-SEC-{index:03d}",
            "timestamp": _iso(now - timedelta(minutes=index * 17 + 3)),
            "category": category,
            "message": message,
            "severity": severity,
            "device_id": device_id,
            "status": "DEMO ONLY",
            "is_mock": True,
        }
        for index, (category, message, severity, device_id) in enumerate(items, start=1)
    ]


def _detections(now):
    items = [
        ("Replay attempt", "Repeated sequence in test fixture", "high", "machine-a", "simulated"),
        ("Spoofing attempt", "Certificate identity mismatch fixture", "critical", "machine-a", "simulated"),
        ("Malformed telemetry", "Missing field fixture", "medium", "machine-a", "simulated"),
    ]
    return [
        {
            "id": f"MOCK-DET-{index:03d}",
            "timestamp": _iso(now - timedelta(hours=index * 2)),
            "classification": classification,
            "description": description,
            "severity": severity,
            "device_id": device_id,
            "incident_status": status,
            "is_mock": True,
        }
        for index, (classification, description, severity, device_id, status) in enumerate(items, start=1)
    ]


def _audit_events(now):
    items = [
        ("device_status", "Machine A heartbeat fixture", "machine-a"),
        ("authentication", "mTLS success fixture", "machine-a"),
        ("configuration", "Retention policy viewed (demo)", "system"),
        ("security_action", "Replay scenario quarantined (demo)", "machine-a"),
        ("telemetry", "Machine A sample accepted (demo)", "machine-a"),
        ("authentication", "Invalid certificate fixture rejected", "machine-a"),
    ]
    return [
        {
            "id": f"MOCK-AUD-{index:03d}",
            "timestamp": _iso(now - timedelta(minutes=index * 41)),
            "event_type": event_type,
            "description": description,
            "actor": actor,
            "result": "DEMO ONLY",
            "is_mock": True,
        }
        for index, (event_type, description, actor) in enumerate(items, start=1)
    ]


def _iso(value):
    return value.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
