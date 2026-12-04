"""Loopback-only, same-origin dashboard API and static-file server."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import sqlite3
from urllib.parse import urlsplit
from urllib.request import urlopen
from urllib.error import URLError

try:
    from .mock_data import build_snapshot
    from .live_data import build_live_snapshot
    from .node_red_provider import fetch_node_red_snapshot
except ImportError:  # Running as `python dashboard/server.py`.
    from mock_data import build_snapshot
    from live_data import build_live_snapshot
    from node_red_provider import fetch_node_red_snapshot


ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / "assets"
ROUTES = {
    "/", "/overview", "/machines", "/telemetry", "/security",
    "/attacks", "/audit", "/analytics", "/grafana", "/settings",
}


def load_snapshot():
    node_red_url = os.environ.get("FORGEGUARD_NODE_RED_SNAPSHOT_URL")
    if node_red_url:
        snapshot = fetch_node_red_snapshot(
            node_red_url,
            os.environ.get("FORGEGUARD_NODE_RED_TOKEN_FILE"),
        )
    else:
        state_file = os.environ.get("FORGEGUARD_BRIDGE_STATE_FILE")
        if not state_file:
            snapshot = build_snapshot()
        else:
            live = build_live_snapshot(state_file)
            snapshot = live if live is not None else build_snapshot()
    snapshot["grafana"] = grafana_status()
    return snapshot


def grafana_status():
    health_url = os.environ.get("FORGEGUARD_GRAFANA_HEALTH_URL")
    browser_url = os.environ.get("FORGEGUARD_GRAFANA_BROWSER_URL")
    if not health_url:
        return {"configured": False, "available": False, "url": browser_url, "source": "health unknown"}
    try:
        with urlopen(health_url, timeout=1.5) as response:
            available = response.status == 200
    except (OSError, URLError, ValueError):
        available = False
    return {"configured": True, "available": available, "url": browser_url, "source": "health check"}


def _bind_host():
    host = os.environ.get("FORGEGUARD_DASHBOARD_HOST", "127.0.0.1")
    if host in {"127.0.0.1", "localhost"}:
        return host
    # A container must listen on its own interface for Docker's loopback-only
    # published port to reach it. The browser-facing host port remains bound
    # to 127.0.0.1 and Host validation below remains restricted to localhost.
    if host == "0.0.0.0" and os.environ.get("FORGEGUARD_DASHBOARD_CONTAINER_BIND") == "1":
        return host
    raise SystemExit("Dashboard API binds to loopback only; container binding requires the explicit deployment setting.")


class DashboardHandler(BaseHTTPRequestHandler):
    server_version = "ForgeGuardDashboard/1.0"

    def do_GET(self):
        host = self.headers.get("Host", "").split(":", 1)[0].lower()
        if host not in {"127.0.0.1", "localhost"}:
            self.send_error(403, "Local dashboard requests only")
            return

        path = urlsplit(self.path).path
        if path == "/api/v1/health":
            try:
                snapshot = load_snapshot()
            except (OSError, sqlite3.Error, ValueError):
                self._json({"status": "unavailable", "service": "forgeguard-dashboard-api"}, status=503)
                return
            self._json({
                "status": "ok",
                "service": "forgeguard-dashboard-api",
                "source": snapshot["source"],
                "live_pipeline": snapshot.get("system", {}).get("pipeline") == "connected",
            })
        elif path == "/api/v1/snapshot":
            try:
                self._json(load_snapshot())
            except (OSError, sqlite3.Error, ValueError):
                self._json({"error": "Configured telemetry state is unavailable."}, status=503)
        elif path in ROUTES:
            self._file(ROOT / "index.html", "text/html; charset=utf-8")
        elif path == "/assets/app.js":
            self._file(ASSETS / "app.js", "text/javascript; charset=utf-8")
        elif path == "/assets/styles.css":
            self._file(ASSETS / "styles.css", "text/css; charset=utf-8")
        else:
            self.send_error(404, "Not found")

    def do_POST(self):
        self.send_error(405, "Dashboard API is read-only")

    def do_PUT(self):
        self.send_error(405, "Dashboard API is read-only")

    def do_DELETE(self):
        self.send_error(405, "Dashboard API is read-only")

    def _json(self, value, status=200):
        body = json.dumps(value, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self._security_headers()
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _file(self, path, content_type):
        try:
            body = path.read_bytes()
        except OSError:
            self.send_error(500, "Dashboard asset unavailable")
            return
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-cache")
        self._security_headers()
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _security_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")

    def log_message(self, fmt, *args):
        # Request URLs are fixed dashboard paths; avoid verbose request logging.
        return


def main():
    host = _bind_host()
    port = int(os.environ.get("FORGEGUARD_DASHBOARD_PORT", "8765"))
    if not 1 <= port <= 65535:
        raise SystemExit("FORGEGUARD_DASHBOARD_PORT must be between 1 and 65535.")
    server = ThreadingHTTPServer((host, port), DashboardHandler)
    print(f"ForgeGuard dashboard demo: http://{host}:{port} (mock data; loopback only)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
