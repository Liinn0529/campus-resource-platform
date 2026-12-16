#!/usr/bin/env python3
"""Static OpenAPI, audit action, room occupancy and nginx checks (REQ-TEST)."""

import argparse
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
BLOCK = "/internal/v1/room-blocks"
RELEASE = BLOCK + "/{sourceModule}/{sourceRefId}"
PRODUCERS = {
    "M1": ("reservation", "V4__completion_and_audit_delivery.sql", "reservation_event_action_check"),
    "M2": ("classroom", "V3__release_and_audit.sql", "classroom_event_action_check"),
    "M3": ("maintenance", "V3__recovery_and_audit.sql", "ticket_event_action_check"),
}


def read(path):
    return path.read_text(encoding="utf-8-sig")


def java(service, name):
    path = service / f"java/cn/campus/resource/{service.parents[1].name.removesuffix('-service')}/{name}.java"
    return re.sub(r"/\*.*?\*/|//[^\n]*", " ", read(path), flags=re.S)


def actions(body, quote):
    # Fail closed on a new syntax instead of silently dropping unrecognized tokens.
    result = set()
    for token in body.split(","):
        value = token.strip()
        if not re.fullmatch(quote + r"[A-Z_]+" + quote, value):
            raise ValueError(f"Unsupported audit action literal {value!r}")
        result.add(value[1:-1])
    return result


def sql_actions(sql, constraint):
    sql = re.sub(r"/\*.*?\*/|--[^\n]*", " ", sql, flags=re.S)
    pattern = (r"\bADD\s+CONSTRAINT\s+" + re.escape(constraint)
               + r"\s+CHECK\s*\(\s*action\s+IN\s*\(([^)]+)\)\s*\)")
    matches = re.findall(pattern, sql, re.I)
    if len(matches) != 1:
        raise ValueError(f"Expected one SQL action check for {constraint}, found {len(matches)}")
    return actions(matches[0], "'")


def allowed_actions(controller, module):
    allowed = re.search(r"\bALLOWED_ACTIONS\s*=\s*Map\.of\s*\((.*?)\)\s*;", controller, re.S)
    if not allowed:
        raise ValueError("AuditController.ALLOWED_ACTIONS not found")
    entries = re.findall(rf'"{module}"\s*,\s*Set\.of\s*\(([^)]*)\)', allowed[1])
    if len(entries) != 1:
        raise ValueError(f"Expected one ALLOWED_ACTIONS set for {module}")
    return actions(entries[0], '"')


def check_audit(module, sql, controller):
    _, filename, constraint = PRODUCERS[module]
    emitted = sql_actions(sql, constraint)
    missing = emitted - allowed_actions(controller, module)
    if missing:
        raise ValueError(f"{module} {filename} missing from AuditController.ALLOWED_ACTIONS: {sorted(missing)}")
    print(f"[OK] {module} audit actions covered: {len(emitted)}")


def check_room_api(paths, controller):
    for method, route in (("post", BLOCK), ("delete", RELEASE)):
        if method not in paths.get(route, {}):
            raise ValueError(f"Missing reservation OpenAPI operation {method.upper()} {route}")
        if not re.search(rf'@{method.title()}Mapping\s*\(\s*"{re.escape(route)}"\s*\)', controller):
            raise ValueError(f"Missing RoomBlockController mapping {method.upper()} {route}")


def check_client(client, module):
    # Check the method/path pair for each operation, including the owner on DELETE.
    source = "classroom-request:" if module == "M2" else "maintenance-ticket:"
    if not re.search(rf'\bString\s+source\s*=\s*"{source}"\s*\+\s*request\.id\(\)\s*;', client):
        raise ValueError(f"{module} OccupancyClient source must be {source}<id>")
    if not re.search(rf'\.post\(\)\s*\.uri\(\s*"{BLOCK}"\s*\)', client):
        raise ValueError(f"{module} OccupancyClient must POST {BLOCK}")
    delete = r"\.(?:method\(\s*(?:org\.springframework\.http\.)?HttpMethod\.DELETE\s*\)|delete\(\))"
    if not re.search(delete + rf'\s*\.uri\(\s*"{BLOCK}/{module}/"\s*\+\s*source\s*\)', client):
        raise ValueError(f"{module} OccupancyClient must DELETE {BLOCK}/{module}/<source>")
    print(f"[OK] {module} POST and DELETE match M1 controller and OpenAPI paths")


def check_gateway(nginx):
    nginx = re.sub(r"#[^\n]*", "", nginx)
    denied = set()
    for names in re.findall(
        r"\blocation\s+~\s+\^/\(([a-z|]+)\)\(/\|\$\)\s*\{\s*return\s+404\s*;\s*\}", nginx
    ):
        denied.update(names.split("|"))
    if not {"internal", "actuator"} <= denied:
        raise ValueError("nginx.conf needs explicit 404 for /internal and /actuator including subpaths")
    if re.search(r"\blocation\s+(?:(?:=|\^~|~\*?)\s+)?\^?/(internal|actuator)\b", nginx):
        raise ValueError("Unexpected separate nginx location for an internal route. Review precedence.")
    print("[OK] nginx.conf blocks /internal and /actuator with 404")


def check(roots):
    from openapi_spec_validator import validate

    specs = {}
    services = {}
    for name, root in roots.items():
        services[name] = root / f"services/{name}-service/src/main"
        path = root / "contracts/openapi" / f"{name}.v1.json"
        spec = json.loads(read(path))
        try:
            validate(spec)
        except Exception as exc:
            raise ValueError(f"Invalid OpenAPI {path.name}: {str(exc)[:600]}") from exc
        specs[name] = spec
        print(f"[OK] {path.name}: {len(spec['paths'])} paths")

    controller = java(services["platform"], "AuditController")
    for module, (service, filename, _) in PRODUCERS.items():
        sql = read(services[service] / "resources/db/migration" / filename)
        check_audit(module, sql, controller)

    check_room_api(specs["reservation"]["paths"], java(services["reservation"], "RoomBlockController"))
    for module in ("M2", "M3"):
        check_client(java(services[PRODUCERS[module][0]], "OccupancyClient"), module)
    check_gateway(read(roots["platform"] / "deploy/nginx/nginx.conf"))


def parse_roots(description):
    parser = argparse.ArgumentParser(description=description)
    for i in range(1, 4):
        parser.add_argument(f"--member{i}-root", type=Path, help="Snapshot root for cross-branch preflight only")
    args = parser.parse_args()
    m1, m2, m3 = args.member1_root, args.member2_root, args.member3_root
    if any((m1, m2, m3)) and not all((m1, m2, m3)):
        parser.error("Cross-branch preflight requires all three --memberN-root options")
    return ({"reservation": m1 or ROOT, "platform": m2 or ROOT,
             "classroom": m3 or ROOT, "maintenance": m3 or ROOT}, bool(m1))


def main():
    roots, preflight = parse_roots(__doc__)
    mode = "CROSS-BRANCH STATIC PREFLIGHT (not an integration test)" if preflight else "STATIC CONTRACT CHECK"
    print(mode, flush=True)
    try:
        check(roots)
    except ImportError as exc:
        print(f"Install openapi-spec-validator in this Python environment: {exc}", file=sys.stderr)
        return 2
    except (OSError, ValueError, KeyError) as exc:
        print(f"{mode} FAILED: {exc}", file=sys.stderr)
        return 1
    print(f"{mode} PASSED")
    return 0


if __name__ == "__main__":
    sys.exit(main())
