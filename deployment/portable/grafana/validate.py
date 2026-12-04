"""Offline checks for ForgeGuard Grafana provisioning assets."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ds = (ROOT / "provisioning/datasources/forgeguard.yaml").read_text()
provider = (ROOT / "provisioning/dashboards/dashboards.yaml").read_text()
compose = (ROOT.parent / "compose.yaml").read_text()
assert "yesoreyeram-infinity-datasource" in ds and "http://nodered:1880" in ds
assert "forgeguard-snapshot" in ds and "apiVersion: 1" in ds
assert "path: /etc/grafana/dashboards" in provider and "disableDeletion: true" in provider
assert "deployment/portable/grafana/Dockerfile" in compose
assert "/etc/grafana/provisioning" in compose and "/etc/grafana/dashboards" in compose
assert "forgeguard_portable_grafana_data" in compose and "host_ip: 127.0.0.1" in compose
assert "grafana cli" in (ROOT / "Dockerfile").read_text()
assert "yesoreyeram-infinity-datasource 3.6.0" in (ROOT / "Dockerfile").read_text()
dashboards = list((ROOT / "dashboards").glob("*.json"))
assert len(dashboards) == 2
for path in dashboards:
    data = json.loads(path.read_text(encoding="utf-8"))
    assert data["uid"] in {"forgeguard-machine-a", "forgeguard-security"}
    assert data["panels"], f"{path.name} has no panels"
    for panel in data["panels"]:
        assert panel["datasource"]["uid"] == "forgeguard-snapshot"
        target = panel["targets"][0]
        assert target["url"] == "http://nodered:1880/api/v1/snapshot"
        assert target["root_selector"] in {"devices[0].history", "devices[0].latest", "devices[0]", "security_events", "detections", "audit_events"}
        for col in target["columns"]:
            assert col["selector"] in {"timestamp", "temperature_c", "vibration_rms_m_s2", "connectivity", "last_seen", "device_type", "is_mock", "category", "severity", "message", "device_id", "classification", "description", "event_type", "actor", "result"}
assert any(panel["title"] == "Device source classification" for panel in json.loads((ROOT / "dashboards/machine-a.json").read_text())["panels"])
assert all(any(column["selector"] == "is_mock" for column in panel["targets"][0]["columns"]) for panel in json.loads((ROOT / "dashboards/security.json").read_text())["panels"])
print(f"Grafana offline validation: PASS ({len(dashboards)} dashboards, provisioned datasource and Compose wiring)")
