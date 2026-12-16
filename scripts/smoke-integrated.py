#!/usr/bin/env python3
"""Read-only HTTP release checks. No credentials or response bodies in logs."""
import argparse
import json
import re
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def check(base, revision):
    url = urlsplit(base)
    if not url.hostname or url.username or url.query or url.fragment or url.path not in ("", "/"):
        raise ValueError("Expected a single origin")
    if url.scheme != "https" and not (
        url.scheme == "http" and url.hostname in ("localhost", "127.0.0.1", "::1")
    ):
        raise ValueError("HTTPS required outside loopback")
    if not re.fullmatch("[0-9a-f]{40}([0-9a-f]{24})?", revision):
        raise ValueError("Full Git SHA required")
    client = build_opener(NoRedirect())

    def get(path, expected=200):
        try:
            response = client.open(base.rstrip("/") + path, timeout=10)
        except HTTPError as error:
            response = error
        with response:
            if response.code != expected:
                raise RuntimeError(f"{path}: HTTP {response.code}, expected {expected}")
            return response.read(1048576) if expected == 200 else b""

    if get("/healthz").strip() != b"ok":
        raise RuntimeError("Gateway health check failed")
    for name in ("platform", "reservation", "classroom", "maintenance"):
        if json.loads(get(f"/status/{name}/health")).get("status") != "UP":
            raise RuntimeError(f"{name} unhealthy")
        info = json.loads(get(f"/status/{name}/info"))
        if info.get("service") != name + "-service" or info.get("gitCommit") != revision:
            raise RuntimeError(f"{name}: unexpected service or Git SHA")
        print(name, "UP", revision)
    get("/api/v1/users", 401)
    for path in ("/internal/v1/room-blocks", "/internal/v1/audit-events",
                 "/actuator/health", "/actuator/info", "/status/platform/env"):
        get(path, 404)
    for path in ("/", "/login", "/student/rooms", "/approvals", "/maintenance", "/admin/audit"):
        if b'<div id="app">' not in get(path):
            raise RuntimeError(f"{path}: missing SPA shell")
    if f'name="campus-revision" content="{revision}"'.encode() not in get("/"):
        raise RuntimeError("Web: unexpected or absent Git SHA")
    print("PASS gateway, Web + four service revisions, protected paths and SPA shell")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--expected-commit", required=True)
    args = parser.parse_args()
    check(args.base_url, args.expected_commit)
