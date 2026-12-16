"""Exercise release checks locally with temporary reports and a loopback server."""
import contextlib
import importlib.util
import io
import json
import os
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest.mock import patch

from gate import SERVICES, coverage

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("smoke", ROOT / "scripts/smoke-integrated.py")
smoke = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(smoke)
SHA = "a" * 40


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        status = 200
        body = b'<div id="app"></div>'
        body += f'<meta name="campus-revision" content="{SHA}" />'.encode()
        if self.path == "/healthz":
            body = b"ok\n"
        elif self.path == "/api/v1/users":
            status = 401
        elif self.path.startswith(("/internal/", "/actuator/")) or self.path.endswith("/env"):
            status = 404
        elif self.path.endswith("/health"):
            body = b'{"status":"UP"}'
        elif self.path.endswith("/info"):
            name = self.path.split("/")[2]
            body = json.dumps({"service": name + "-service", "gitCommit": SHA}).encode()
        if self.path in self.server.responses:
            status, body = self.server.responses[self.path]
        self.send_response(status)
        if status == 302:
            self.send_header("Location", "/")
        self.end_headers()
        self.wfile.write(body)


class ReleaseChecks(unittest.TestCase):
    def setUp(self):
        output = contextlib.redirect_stdout(io.StringIO())
        output.__enter__()
        self.addCleanup(output.__exit__, None, None, None)

    def test_http(self):
        with HTTPServer(("127.0.0.1", 0), Fixture) as server:
            url = f"http://127.0.0.1:{server.server_port}"
            worker = threading.Thread(target=server.serve_forever, args=(0.05,))
            worker.start()
            try:
                server.responses = {}
                smoke.check(url, SHA)
                for path, status, body in [
                    ("/status/maintenance/info", 200, b'{"service":"maintenance-service","gitCommit":"old"}'),
                    ("/status/reservation/health", 200, b'{"status":"DOWN"}'),
                    ("/internal/v1/audit-events", 200, b""),
                    ("/api/v1/users", 200, b""),
                    ("/actuator/info", 302, b""),
                    ("/", 200, b'<div id="app"></div><meta name="campus-revision" content="old" />'),
                    ("/login", 200, b"not the app"),
                ]:
                    with self.subTest(path=path):
                        server.responses = {path: (status, body)}
                        with self.assertRaises(RuntimeError):
                            smoke.check(url, SHA)
            finally:
                server.shutdown()
                worker.join()

    def test_reject_plaintext_public_url(self):
        with self.assertRaises(ValueError):
            smoke.check("http://example.invalid", SHA)

    @patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": ""})
    def test_four_reports_required(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            report = ('<report><counter type="LINE" covered="60" missed="40"/>'
                      '<counter type="BRANCH" covered="5" missed="5"/></report>')
            for service in SERVICES:
                path = root / f"{service}-service/target/site/jacoco/jacoco.xml"
                path.parent.mkdir(parents=True)
                path.write_text(report)
            coverage(root)
            path.write_text(report.replace('covered="60"', 'covered="59"'))
            with self.assertRaises(ValueError):
                coverage(root)
            path.unlink()
            with self.assertRaises(FileNotFoundError):
                coverage(root)


if __name__ == "__main__":
    unittest.main(verbosity=2)
