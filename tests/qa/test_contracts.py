"""Regression tests for QA logic only. The live checks use real service sources and PostgreSQL."""

import importlib.util
from pathlib import Path
import subprocess
import sys
import unittest

SCRIPTS = Path(__file__).resolve().parents[2] / "scripts"


def load_script(name):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / f"{name}.py")
    script = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(script)
    return script


contracts = load_script("check-contracts")
db = load_script("check-database")


class ContractRegressionTests(unittest.TestCase):
    def test_missing_action_in_producer_set_cannot_be_supplied_by_another_module(self):
        sql = """ALTER TABLE reservation.reservation_event
            ADD CONSTRAINT reservation_event_action_check
            CHECK (action IN ('CREATED', 'COMPLETED'));"""
        controller = """ALLOWED_ACTIONS = Map.of(
            "M1", Set.of("CREATED"), "M2", Set.of("COMPLETED"));"""
        with self.assertRaisesRegex(ValueError, "COMPLETED"):
            contracts.check_audit("M1", sql, controller)

    def test_unknown_sql_syntax_does_not_silently_drop_values(self):
        for sql in ["-- ADD CONSTRAINT rules CHECK (action IN ('CREATE'))",
                    "ADD CONSTRAINT rules CHECK (action IN ('CREATE', f()))"]:
            with self.subTest(statement=sql), self.assertRaises(ValueError):
                contracts.sql_actions(sql, "rules")

    def test_route_without_delete_operation_fails(self):
        paths = {contracts.BLOCK: {"post": {}}, contracts.RELEASE: {"post": {}}}
        with self.assertRaisesRegex(ValueError, "DELETE"):
            contracts.check_room_api(paths, '@PostMapping("/internal/v1/room-blocks")')

    def test_client_cannot_release_another_source(self):
        client = '''String source = "classroom-request:" + request.id();
                    http.post().uri("/internal/v1/room-blocks");
                    http.method(HttpMethod.DELETE).uri("/internal/v1/room-blocks/M3/" + source);'''
        with self.assertRaisesRegex(ValueError, "M2.+DELETE"):
            contracts.check_client(client, "M2")

    def test_gateway_requires_effective_404_instead_of_comment_or_redirect(self):
        rule = "location ~ ^/(internal|actuator|api|status)(/|$) { return 404; }"
        for config in ("# " + rule, rule.replace("404", "302"), rule.replace("actuator|", ""),
                       "location ^~ /internal/ { proxy_pass http://backend; }\n" + rule):
            with self.subTest(config=config), self.assertRaises(ValueError):
                contracts.check_gateway(config)

    def test_cli_rejects_incomplete_preflight_and_mixed_database_modes(self):
        for command in (["check-contracts.py", "--member1-root", "."],
                        ["check-database.py", "--phase7", "--integrated"],
                        ["check-database.py", "--integrated", "--upgrade-snapshot", "bad.json"]):
            result = subprocess.run([sys.executable, "-B", str(SCRIPTS / command[0]), *command[1:]],
                                    capture_output=True, check=False)
            self.assertEqual(result.returncode, 2)
            self.assertIn(b"error:", result.stderr)


class OccupancyReceiptTests(unittest.TestCase):
    def test_releasing_allows_an_acknowledgment_in_flight_but_approved_cannot_be_released(self):
        receipt = ["M2", "CLASSROOM_BOOKING", "classroom-request:7", 2, None, 10, 12, "RELEASED"]
        db.check_receipt("M2", [7, "RELEASING", 23, 2, 10, 12], {23: receipt})
        with self.assertRaisesRegex(AssertionError, "RELEASED"):
            db.check_receipt("M2", [7, "APPROVED", 23, 2, 10, 12], {23: receipt})

    def test_repair_checks_id_module_type_reference_room_seat_time_and_status(self):
        source = [8, "WAITING_ACCEPTANCE", 24, 2, 10, None]
        receipt = ["M3", "MAINTENANCE", "maintenance-ticket:8", 2, None, 10, None, "ACTIVE"]
        db.check_receipt("M3", source, {24: receipt})
        with self.assertRaisesRegex(AssertionError, "missing"):
            db.check_receipt("M3", source, {25: receipt})
        for index, invalid in enumerate(["M2", "CLASSROOM_BOOKING", "maintenance-ticket:9", 3, 5, 11, 12, "RELEASED"]):
            changed = receipt.copy()
            changed[index] = invalid
            with self.subTest(index=index), self.assertRaises(AssertionError):
                db.check_receipt("M3", source, {24: changed})


if __name__ == "__main__":
    unittest.main()
