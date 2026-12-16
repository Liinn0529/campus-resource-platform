"""Runner regression tests using generated build reports. They do not count as service tests."""

import importlib.util
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path
from unittest.mock import patch


PATH = Path(__file__).resolve().parents[2] / "scripts/run-mutation-matrix.py"
SPEC = importlib.util.spec_from_file_location("matrix", PATH)
matrix = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(matrix)
RULE = matrix.MUTANTS["m1-time-rules"]
TEST = next(name for name in RULE.assertions if name.startswith("TimeRulesTest."))
EXPECTED = {TEST: RULE.assertions[TEST]}
MESSAGE = "Expected cn.campus.resource.reservation.ApiFailure to be thrown, but nothing was thrown."


def report(path, result=None, *, test=TEST, message=MESSAGE, kind="org.opentest4j.AssertionFailedError"):
    path.mkdir(parents=True, exist_ok=True)
    suite = ET.Element("testsuite", tests="1", failures=str(int(result == "failure")),
                       errors=str(int(result == "error")), skipped=str(int(result == "skipped")))
    name, method = test.split(".")
    case = ET.SubElement(suite, "testcase", classname=f"cn.campus.resource.reservation.{name}", name=method)
    if result:
        node = ET.SubElement(case, result, type=kind, message=message)
        node.text = f"at cn.campus.resource.reservation.{test}({name}.java:49)"
    ET.ElementTree(suite).write(path / "TEST-TimeRulesTest.xml")


class MatrixTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.work = Path(temp.name)
        self.original = b"class Example {\r\n " + RULE.edits[0][0].encode() + b"\r\n}\r\n"
        self.changed, _ = matrix.mutate(self.original, RULE.edits)

    def test_missing_or_ambiguous_guard_is_rejected(self):
        for data in (b"", self.original + self.original):
            with self.subTest(data=data), self.assertRaises(ValueError):
                matrix.mutate(data, RULE.edits)

    def test_only_the_action_check_is_removed(self):
        edits = matrix.MUTANTS["d-audit"].edits
        first = "if (!expectedType.equals(input.entityType())"
        changed, _ = matrix.mutate((first + "\r\n  " + edits[0][0]).encode(), edits)
        self.assertEqual(changed, (first + "\r\n  || false) {").encode())

    def test_double_guard_and_single_control_experiment_are_distinct(self):
        edits = matrix.MUTANTS["m2-approval-sync"].edits
        source = "\n".join(x[0] for x in edits).encode()
        both, locations = matrix.mutate(source, edits)
        self.assertNotIn(b"applicantId()", both)
        self.assertEqual([1, 2], [row["line"] for row in locations])
        first, _ = matrix.mutate(source, edits[:1])
        self.assertIn(b"row.applicantId() == actor.id()", first)

    def test_http_assertion_does_not_retain_response_body(self):
        message = "[private test payload]\nexpected: 403 FORBIDDEN\n but was: 409 CONFLICT"
        self.assertEqual(matrix.assertion_difference(message), "403->409")
        self.assertEqual(matrix.assertion_difference("expected: 1L\n but was: 3L"), "1->3")

    def test_no_reports_errors_skips_flakes_or_wrong_failure_type_are_not_kills(self):
        for result in ("missing", "skipped", "error", "flakyFailure", "failure"):
            path = self.work / result
            if result != "missing":
                report(path, result, kind="java.lang.IllegalStateException")
            with self.subTest(result=result), self.assertRaises(ValueError):
                matrix.read_reports(path, {})

    def test_only_the_expected_failure_can_kill(self):
        for method, message, code in (
            ("TimeRulesTest.someOtherTest", MESSAGE, 1),
            (TEST, "expected: 200 OK\n but was: 503 SERVICE_UNAVAILABLE", 1),
            (TEST, MESSAGE, 0),
            (TEST, MESSAGE, 137),
        ):
            record = {"exit_code": code}
            report(self.work, "failure", test=method, message=message)
            matrix.read_reports(self.work, record)
            with self.subTest(method=method, message=message, code=code), self.assertRaises(ValueError):
                matrix.classify(record, EXPECTED)

    def simulate(self, stages):
        # Inject build outputs only at the runner boundary, never into a business service.
        target = self.work / RULE.file
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(self.original)
        self.history = []
        self.summary = {"unit_only": True, "test_class": "TimeRulesTest", "stages": {}}

        def build(work, summary, stage, module, *goals):
            self.history.append(stage)
            self.assertEqual(target.read_bytes(), self.changed if stage == "mutant" else self.original)
            path = work / module / "target/surefire-reports"
            self.assertFalse(path.exists(), "stale result pollution")
            outcome = stages.get(stage)
            if outcome == "interrupted":
                raise KeyboardInterrupt
            if outcome != "compile-error":
                report(path, outcome)
            result = summary["stages"][stage] = {"exit_code": int(outcome is not None)}
            return result

        with patch.object(matrix, "maven", side_effect=build):
            try:
                return matrix.experiment(self.work, self.summary, RULE, self.original, self.changed, EXPECTED)
            finally:
                self.assertEqual(target.read_bytes(), self.original)

    def test_three_runs_and_evidence(self):
        self.assertEqual(self.simulate({"mutant": "failure"}), "KILLED")
        self.assertEqual(self.history, ["baseline", "mutant", "restored"])
        self.assertEqual(self.summary["stages"]["mutant"]["failures"][0]["line"], 49)

    def test_survivor_is_not_credited(self):
        self.assertEqual(self.simulate({}), "SURVIVED")
        self.assertTrue(self.summary["restored"])

    def test_a_failing_baseline_stops_before_injection(self):
        with self.assertRaises(ValueError):
            self.simulate({"baseline": "failure"})
        self.assertEqual(self.history, ["baseline"])

    def test_compile_error_cannot_reuse_a_previous_report(self):
        with self.assertRaises(ValueError):
            self.simulate({"mutant": "compile-error"})
        self.assertEqual(self.history, ["baseline", "mutant", "restored"])

    def test_failed_restoration_run_invalidates_a_kill(self):
        with self.assertRaises(ValueError):
            self.simulate({"mutant": "failure", "restored": "failure"})

    def test_interrupt_still_restores_bytes(self):
        with self.assertRaises(KeyboardInterrupt):
            self.simulate({"mutant": "interrupted"})
        self.assertTrue(self.summary["restored"])


if __name__ == "__main__":
    unittest.main()
