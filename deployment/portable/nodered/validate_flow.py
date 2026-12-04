"""Offline structural checks for the committed ForgeGuard Node-RED flow."""
import json
from pathlib import Path

root = Path(__file__).resolve().parent
flows = json.loads((root / "flows.json").read_text(encoding="utf-8"))
ids = {node["id"] for node in flows}
assert len(ids) == len(flows), "duplicate Node-RED node IDs"
http = next(n for n in flows if n["type"] == "http in")
assert (http["method"], http["url"]) == ("get", "/api/v1/snapshot")
health = next(n for n in flows if n["id"] == "fg-health-in")
assert (health["method"], health["url"]) == ("get", "/healthz")
health_fn = next(n for n in flows if n["id"] == "fg-health-response-data")
assert "status:'ok'" in health_fn["func"]
fn = next(n for n in flows if n["id"] == "fg-snapshot")
assert "libs" not in fn, "runtime palette installation would delay API flow startup"
settings = (root / "settings.js").read_text(encoding="utf-8")
assert "httpNodeRoot: '/'" in settings
assert "Database: require('better-sqlite3')" in settings
assert "readonly:true" in fn["func"] and "fileMustExist:true" in fn["func"]
assert fn["outputs"] == 2
assert "pending_telemetry" in fn["func"] and "NOT EXISTS" in fn["func"]
assert "a.is_mock" in fn["func"]
assert "is_mock FROM security_events" in fn["func"]
assert "X-M2M-Origin" in fn["func"] and "FORGEGUARD_NODE_RED_ORIGIN_FILE" in fn["func"]
assert "CREATE TABLE" not in fn["func"].upper()
assert "INSERT INTO" not in fn["func"].upper() and "UPDATE " not in fn["func"].upper()
mobius = next(n for n in flows if n["id"] == "fg-mobius-http")
assert mobius["type"] == "http request" and mobius["method"] == "use"
verified = next(n for n in flows if n["id"] == "fg-snapshot-verified")
assert "Mobius did not return the expected resource" in verified["func"]
assert "device_id !== 'machine-a'" in verified["func"]
assert "source:telemetry.is_mock?'synthetic':'live'" in verified["func"]
assert "Boolean(telemetry.is_mock) !== Boolean(source.is_mock)" in verified["func"]
assert "is_mock:Boolean(e.is_mock)" in verified["func"]
assert "verified:true" in verified["func"]
assert any(n["type"] == "catch" and "fg-mobius-http" in n.get("scope", []) for n in flows)
assert {"http response", "http in", "http request", "catch", "function"}.issubset({n["type"] for n in flows})
assert "Mobius ContentInstance retrieval is unavailable" in next(n for n in flows if n["id"] == "fg-mobius-error")["func"]
print("Node-RED flow structure: PASS (read-only delivered-history projection, direct authenticated Mobius retrieval, and safe failure route)")
