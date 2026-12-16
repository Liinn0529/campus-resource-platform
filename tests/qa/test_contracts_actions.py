#!/usr/bin/env python3
"""Demonstrate detection of omitted audit actions against actual source files, entirely in memory."""

from pathlib import Path
import re
import sys

from test_contracts import contracts


def omit_action(controller, module, action):
    start = controller.index("ALLOWED_ACTIONS")
    start = controller.index('"' + module + '"', start)
    start = controller.index("(", start) + 1
    stop = controller.index(")", start)
    body = controller[start:stop]
    token = re.escape(f'"{action}"')
    changed, count = re.subn(rf"{token}\s*,|,\s*{token}", "", body, count=1)
    if count != 1:
        raise ValueError(f"Cannot isolate {module} {action} in the real controller")
    return controller[:start] + changed + controller[stop:]


def main():
    roots, preflight = contracts.parse_roots(__doc__)
    print("STATIC NEGATIVE TESTS", "(cross-branch)" if preflight else "(single checkout)")
    source = Path("src/main")
    path = roots["platform"] / "services/platform-service" / source / "java/cn/campus/resource/platform/AuditController.java"
    controller = contracts.read(path)
    for module, (service, filename, constraint) in contracts.PRODUCERS.items():
        migration = roots[service] / f"services/{service}-service" / source / "resources/db/migration" / filename
        sql = contracts.read(migration)
        contracts.check_audit(module, sql, controller)
        actions = contracts.sql_actions(sql, constraint)
        for action in sorted(actions):
            changed = omit_action(controller, module, action)
            try:
                contracts.check_audit(module, sql, changed)
            except ValueError as exc:
                if f"missing from AuditController.ALLOWED_ACTIONS: ['{action}']" not in str(exc):
                    raise
                if action in ("COMPLETED", "RECOVERY_REQUESTED"):
                    print("[EXPECTED REJECTION]", exc)
            else:
                raise AssertionError(f"Undetected missing action {module} {action}")
        print(f"[OK] {module}: {len(actions)}/{len(actions)} omissions rejected")
        contracts.check_audit(module, sql, controller)
    if contracts.read(path) != controller:
        raise AssertionError("Controller changed during the experiment")
    print("PASS: all in-memory omissions detected, original controller unchanged")


if __name__ == "__main__":
    try:
        main()
    except (AssertionError, OSError, ValueError) as error:
        sys.exit(f"Audit regression failed: {error}")
