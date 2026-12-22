import json
from http.server import ThreadingHTTPServer
from datetime import datetime, timezone
import os
from pathlib import Path
import sqlite3
import tempfile
from threading import Thread
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from unittest.mock import MagicMock, patch

from bridge.telemetry_bridge import TelemetryStore
from live_data import build_live_snapshot
from server import DashboardHandler, ROUTES, _bind_host, grafana_status, load_snapshot


class DashboardApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), DashboardHandler)
        cls.thread = Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=2)

    def get(self, path):
        return urlopen(self.base + path, timeout=2)

    def test_health_is_explicitly_mock_and_not_live(self):
        with self.get("/api/v1/health") as response:
            data = json.load(response)
            self.assertEqual(response.status, 200)
            self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual(data["source"], "mock")
        self.assertFalse(data["live_pipeline"])

    def test_grafana_health_unknown_available_and_unavailable_states(self):
        with patch.dict(os.environ, {}, clear=True):
            state = grafana_status()
        self.assertEqual(state["source"], "health unknown")
        self.assertFalse(state["configured"])
        self.assertFalse(state["available"])

        response = MagicMock(status=200)
        response.__enter__.return_value = response
        with patch.dict(os.environ, {
            "FORGEGUARD_GRAFANA_HEALTH_URL": "http://grafana:3000/api/health",
            "FORGEGUARD_GRAFANA_BROWSER_URL": "http://127.0.0.1:3000",
        }, clear=True), patch("server.urlopen", return_value=response):
            state = grafana_status()
        self.assertTrue(state["configured"])
        self.assertTrue(state["available"])
        self.assertEqual(state["url"], "http://127.0.0.1:3000")

        with patch.dict(os.environ, {
            "FORGEGUARD_GRAFANA_HEALTH_URL": "http://grafana:3000/api/health",
        }, clear=True), patch("server.urlopen", side_effect=OSError("offline")):
            state = grafana_status()
        self.assertTrue(state["configured"])
        self.assertFalse(state["available"])

    def test_synthetic_snapshot_still_reports_configured_grafana_health(self):
        response = MagicMock(status=200)
        response.__enter__.return_value = response
        with patch.dict(os.environ, {
            "FORGEGUARD_GRAFANA_HEALTH_URL": "http://grafana:3000/api/health",
        }, clear=True), patch("server.urlopen", return_value=response):
            snapshot = load_snapshot()
        self.assertEqual(snapshot["source"], "mock")
        self.assertTrue(snapshot["is_mock"])
        self.assertTrue(snapshot["grafana"]["configured"])
        self.assertTrue(snapshot["grafana"]["available"])

    def test_snapshot_uses_normalized_device_schema_and_mock_labels(self):
        with self.get("/api/v1/snapshot") as response:
            data = json.load(response)
        self.assertTrue(data["is_mock"])
        self.assertEqual(data["source"], "mock")
        self.assertEqual({item["device_id"] for item in data["devices"]}, {"machine-a"})
        for device in data["devices"]:
            self.assertTrue(device["is_mock"])
            self.assertEqual(device["device_type"], "physical")
            self.assertEqual(device["connectivity"], "NOT CONNECTED")
            self.assertTrue({"temperature_c", "vibration_rms_m_s2", "sequence", "timestamp", "machine_status"}.issubset(device["latest"]))
        self.assertNotIn("Machine B", json.dumps(data))
        self.assertTrue(all(event["is_mock"] for event in data["security_events"]))
        self.assertTrue(all(item["is_mock"] for item in data["detections"]))
        self.assertTrue(all(item["is_mock"] for item in data["audit_events"]))

    def test_live_bridge_state_is_read_only_and_physical_machine_a_only(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "bridge.sqlite3"
            store = TelemetryStore(path)
            now = datetime.now(timezone.utc).replace(microsecond=0)
            timestamp = now.isoformat(timespec="seconds").replace("+00:00", "Z")
            store.accept({
                "device_id": "machine-a", "timestamp": timestamp, "sequence": 3,
                "temperature_c": 48.5, "vibration": 1.25, "status": "OK",
            }, now)
            store.record_rejection("malformed_json", "synthetic test event", now, is_mock=True)
            store.record_rejection("replay_detected", "duplicate telemetry rejected", now)
            with sqlite3.connect(path) as db:
                before = db.execute("SELECT name, type FROM sqlite_master ORDER BY type, name").fetchall()

            snapshot = build_live_snapshot(path, now)

            with sqlite3.connect(path) as db:
                after = db.execute("SELECT name, type FROM sqlite_master ORDER BY type, name").fetchall()
            self.assertEqual(before, after, "dashboard reads must not create or alter tables")
            self.assertEqual(snapshot["source"], "live")
            self.assertFalse(snapshot["is_mock"])
            self.assertTrue(snapshot["verified"])
            self.assertEqual([device["device_id"] for device in snapshot["devices"]], ["machine-a"])
            self.assertEqual(snapshot["devices"][0]["device_type"], "physical")
            self.assertEqual(snapshot["devices"][0]["latest"]["vibration_rms_m_s2"], 1.25)
            self.assertEqual(snapshot["security_events"][0]["category"], "replay_detected")
            self.assertFalse(snapshot["security_events"][0]["is_mock"])
            self.assertTrue(snapshot["security_events"][1]["is_mock"])
            self.assertFalse(snapshot["detections"][0]["is_mock"])
            self.assertTrue(snapshot["detections"][1]["is_mock"])
            self.assertFalse(snapshot["audit_events"][0]["is_mock"])
            self.assertTrue(snapshot["audit_events"][1]["is_mock"])
            self.assertNotIn("Machine B", json.dumps(snapshot))

    def test_configured_but_unavailable_bridge_state_fails_instead_of_masking_outage(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(
            os.environ, {"FORGEGUARD_BRIDGE_STATE_FILE": str(Path(directory) / "missing.sqlite3")}
        ):
            with self.assertRaises(HTTPError) as caught:
                self.get("/api/v1/snapshot")
            self.assertEqual(caught.exception.code, 503)

    def test_all_nine_page_routes_serve_the_dashboard_shell(self):
        self.assertEqual(len(ROUTES) - 1, 9)
        for path in sorted(ROUTES):
            with self.subTest(path=path), self.get(path) as response:
                self.assertEqual(response.status, 200)
                self.assertIn("text/html", response.headers["Content-Type"])
                self.assertIn("id=\"navigation\"", response.read().decode("utf-8"))

    def test_static_assets_and_security_headers(self):
        with self.get("/assets/app.js") as response:
            script = response.read().decode("utf-8")
            self.assertIn("function chartSvg", script)
            self.assertIn("function renderMachines", script)
            self.assertIn("MACHINES ONLINE", script)
            self.assertIn("function telemetryFeedTable", script)
            self.assertIn("Incoming telemetry messages", script)
            self.assertIn('telemetry-feed-heading', script)
            self.assertIn('telemetry-feed-content', script)
            self.assertNotIn('telemetry-feed-details', script)
            self.assertIn("function exportTelemetryCsv", script)
            self.assertIn("function filterRows", script)
            self.assertIn("One row per unique bridge event", script)
            self.assertIn('"/attacks", "/audit"', script)
            self.assertIn('"Security events"', script)
            self.assertNotIn('["/attacks", "Attack detection"', script)
            self.assertNotIn('["/audit", "Audit logs"', script)
            for route in ("/overview", "/machines", "/telemetry", "/security", "/attacks", "/audit", "/analytics", "/grafana", "/settings"):
                self.assertIn(f'"{route}"', script)
            self.assertIn("Data could not be loaded", script)
            self.assertIn("window.setInterval", script)
            self.assertIn("sidebar-status-title", script)
            self.assertIn('role="img"', script)
            self.assertEqual(response.headers["X-Content-Type-Options"], "nosniff")
            self.assertEqual(response.headers["X-Frame-Options"], "DENY")
        with self.get("/assets/styles.css") as response:
            css = response.read().decode("utf-8")
            self.assertIn("@media (max-width: 640px)", css)
            self.assertIn(":focus-visible", css)
            self.assertIn(".grafana-links", css)
            self.assertIn(".grafana-empty > .callout", css)
        with self.get("/assets/app.js") as response:
            script = response.read().decode("utf-8")
            self.assertIn("forgeguard-e28094-machine-a-monitoring", script)
            self.assertIn("forgeguard-e28094-security-monitoring", script)

    def test_api_is_read_only_and_rejects_non_local_host(self):
        request = Request(self.base + "/api/v1/snapshot", method="POST")
        with self.assertRaises(HTTPError) as caught:
            urlopen(request, timeout=2)
        self.assertEqual(caught.exception.code, 405)

        request = Request(self.base + "/api/v1/snapshot", headers={"Host": "attacker.example"})
        with self.assertRaises(HTTPError) as caught:
            urlopen(request, timeout=2)
        self.assertEqual(caught.exception.code, 403)

    def test_no_database_credentials_are_in_browser_assets(self):
        with self.get("/assets/app.js") as response:
            script = response.read().decode("utf-8").lower()
        with self.get("/") as response:
            html = response.read().decode("utf-8").lower()
        combined = script + html
        self.assertNotIn("mysql_password", combined)
        self.assertNotIn("database_url", combined)
        self.assertNotIn("conf.seal", combined)

    def test_dashboard_container_bind_requires_explicit_opt_in(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(_bind_host(), "127.0.0.1")
        with patch.dict(os.environ, {
            "FORGEGUARD_DASHBOARD_HOST": "0.0.0.0",
            "FORGEGUARD_DASHBOARD_CONTAINER_BIND": "1",
        }):
            self.assertEqual(_bind_host(), "0.0.0.0")
        with patch.dict(os.environ, {
            "FORGEGUARD_DASHBOARD_HOST": "0.0.0.0",
            "FORGEGUARD_DASHBOARD_CONTAINER_BIND": "0",
        }):
            with self.assertRaises(SystemExit):
                _bind_host()


if __name__ == "__main__":
    unittest.main()
