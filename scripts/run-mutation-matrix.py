#!/usr/bin/env python3
"""Run one guard mutation in a private Maven reactor. No checkout file is edited.

Exit 0: observed the expected assertion, then re-tested the restored source.
Exit 1: mutant survived. Exit 2: invalid experiment, including environment errors.
Set MAVEN_CMD to a Maven executable path. MAVEN_ARGS is handled by Maven 3.9.
"""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


@dataclass(frozen=True)
class Mutant:
    invariant: str
    title: str
    service: str
    java_class: str
    edits: tuple[tuple[str, str], ...]
    # Expected assertion differences. Never log full response bodies or test JVM properties.
    assertions: dict[str, str]

    @property
    def module(self):
        return f"services/{self.service}-service"

    @property
    def file(self):
        return f"{self.module}/src/main/java/cn/campus/resource/{self.service}/{self.java_class}.java"


MUTANTS = {
    "d-rbac": Mutant(
        "INV-06", "Token invalidation after a password change", "platform", "PlatformSecurity",
        (("if (user == null || !user.enabled() || user.authVersion() != authVersion) { throw invalid(); }",
          "if (user == null || !user.enabled()) { throw invalid(); }"),),
        {
            "AuthenticationApiTest.passwordChangeUsesBcryptAndInvalidatesThePreviousTokenAndPassword": "401->200",
            "AuthenticationApiTest.rejectsSignedTokensWithInvalidIssuerAudienceExpiryNotBeforeAndAuthenticationVersion": "401->200",
        },
    ),
    "d-audit": Mutant(
        "INV-11", "Audit action allowlist", "platform", "AuditController",
        (("|| !ALLOWED_ACTIONS.get(input.sourceModule()).contains(input.action())) {", "|| false) {"),),
        {
            "ExternalAuditApiTest.auditReceiverRequiresCredentialToMatchModuleAndEnforcesActionAndEntityAllowlist": "422->201",
            "ExternalAuditApiTest.completionReleaseAndRecoveryEventsReplayOnlyForTheirOwnModules": "422->201",
        },
    ),
    "m1-time-rules": Mutant(
        "INV-04", "Maximum reservation duration", "reservation", "TimeRules",
        (("if (Duration.between(interval.startAt(), interval.endAt()).getSeconds() > (long) maxHours * 3600) {",
          "if (false) {"),),
        {
            "TimeRulesTest.appliesTheCurrentMaximumAndFailsClosedForAnInvalidUpstreamSetting": "ApiFailure not thrown",
            "ReservationWorkflowTest.validatesPastWholeHourOrderingDurationAndUntrustedOwnerFieldsBeforeWriting": "422->201",
            "ReservationWorkflowTest.latestParametersAndDisabledResourcesAreRecheckedForCreateAndRebook": "422->201",
        },
    ),
    "m1-room-lock": Mutant(
        "INV-01/02", "Conflicting room blocks", "reservation", "RoomBlockController",
        (("if (blocks.conflict(input.roomId(), input.startAt().toInstant(),",
          "if (false && blocks.conflict(input.roomId(), input.startAt().toInstant(),"),),
        {
            "RoomBlockTest.blocksEverySeatAllowsAdjacentIntervalsAndReleasesOnlyItsOwnSource": "409->201",
            "RoomBlockTest.maintenanceOpenIntervalConflictsWithExistingBookingsAndRestoresAvailability": "409->201",
            "RoomBlockTest.firstRoomLockSerializesSeatClassroomAndMaintenanceRequests": "1->2|1->3",
        },
    ),
    "m1-lifecycle": Mutant(
        "INV-05", "Check-in code verification", "reservation", "LifecycleService",
        (("if (!platform.verifyCheckinCode(previous.roomId(), code)) {", "if (false) {"),),
        {
            "ReservationLifecycleTest.validatesTheActualDCodeForTheBookingsRoomAndRejectsWrongValuesWithoutWriting": "422->200",
            "ReservationLifecycleTest.realDCodeLookupTimeoutFailsClosedWithoutChangingTheReservation": "503->200",
        },
    ),
    "m2-approval-sync": Mutant(
        "INV-07", "No self-approval before and after locking", "classroom", "ClassroomService",
        # The transaction repeats the same invariant. Removing only the first check
        # should leave the second effective. Use --m2-first-only to test that case.
        (
            ("if (actor.id() == previous.applicantId() || !canReview(actor, previous.roomId())",
             "if (!canReview(actor, previous.roomId())"),
            ("if (row.applicantId() == actor.id() || !canReview(actor, row.roomId())",
             "if (!canReview(actor, row.roomId())"),
        ),
        {"ClassroomWorkflowTest.forbidsOwnApprovalAndTheSameHumanCompletingBothStagesEvenWithBothRoles": "403->200"},
    ),
    "m3-maintenance-sync": Mutant(
        "INV-08", "No self-assignment of a maintenance ticket", "maintenance", "MaintenanceService",
        (("if (row.reporterId()==assignee) { throw forbidden(); }", "if (false) { throw forbidden(); }"),),
        # A DB CHECK can still reject the write with 409. The API must return 403.
        {"MaintenanceWorkflowTest.eligibleReporterCannotBeAssignedToTheirOwnTicket": "403->409|403->200"},
    ),
}


def mutate(original, edits):
    changed = original
    locations = []
    for before, after in edits:
        needle = before.encode()
        if original.count(needle) != 1:
            raise ValueError(f"Expected one exact match, got {original.count(needle)}: {before}")
        line = original[:original.index(needle)].count(b"\n") + 1
        locations.append({"line": line, "before": before, "after": after})
        changed = changed.replace(needle, after.encode(), 1)
    return changed, locations


def assertion_difference(message):
    """Retain only the expected exception or numeric delta, never the response body."""
    if re.search(r"Expected [\w.]+\.ApiFailure to be thrown, but nothing was thrown", message):
        return "ApiFailure not thrown"
    match = re.search(r"expected:\s*<?(\d+)L?\b[^\n]*?\s+but was:\s*<?(\d+)L?\b", message, re.I)
    return "->".join(match.groups()) if match else "unrecognized"


def read_reports(directory, record):
    tests = []
    failures = record["failures"] = []
    for report in sorted(directory.glob("TEST-*.xml")):
        suite = ET.parse(report).getroot()
        cases = suite.findall("testcase")
        for key, observed in (("tests", len(cases)), ("failures", len(suite.findall("testcase/failure")))):
            if int(suite.attrib[key]) != observed:
                raise ValueError(f"Inconsistent {key} in {report.name}")
        if (int(suite.attrib["errors"]) or int(suite.attrib["skipped"])
                or any(c.tag in ("error", "skipped", "flakyFailure", "flakyError") for t in cases for c in t)):
            raise ValueError(f"Errors, skips or flaky tests in {report.name}")
        for case in cases:
            name = case.attrib["classname"].split(".")[-1] + "." + case.attrib["name"]
            tests.append(name)
            for failure in case.findall("failure"):
                kind = failure.get("type", "")
                if kind not in ("java.lang.AssertionError", "org.opentest4j.AssertionFailedError",
                                "org.junit.ComparisonFailure", "org.opentest4j.MultipleFailuresError"):
                    raise ValueError(f"Non-assertion failure in {name}: {kind}")
                trace = failure.text or ""
                line = re.search(r"\b" + re.escape(name) + r"\(\w+\.java:(\d+)\)", trace)
                failures.append({"test": name, "type": kind, "line": int(line[1]) if line else None,
                                 "difference": assertion_difference(failure.get("message") or trace)})
    if not tests or len(set(tests)) != len(tests):
        raise ValueError("Missing or duplicate Surefire test results")
    record["tests"] = len(tests)
    return set(tests)


def classify(record, expected):
    code = record["exit_code"]
    failures = record["failures"]
    if code == 0 and not failures:
        return "SURVIVED"
    if code != 1 or not failures:
        raise ValueError("Maven exit and assertion results disagree")
    for failure in failures:
        name = failure["test"]
        if name not in expected or failure["difference"] not in expected[name].split("|"):
            raise ValueError(f"Unexpected assertion: {name} ({failure['difference']})")
    return "KILLED"


def copy_reactor(source, work):
    # Only source inputs, never previous reports, JARs, .git, or the developer's .env.
    shutil.copyfile(source / "pom.xml", work / "pom.xml")
    for part in ("deploy/postgres", "tests/java"):
        shutil.copytree(source / part, work / part)
    for pom in source.glob("services/*/pom.xml"):
        module = work / pom.parent.relative_to(source)
        shutil.copytree(pom.parent / "src", module / "src")
        shutil.copyfile(pom, module / "pom.xml")


def maven(work, summary, stage, modules, *goals):
    cmd = ["-B", "-ntp", "-pl", modules, *goals, "-DgitCommit=" + summary["build_revision"]]
    record = summary["stages"][stage] = {"command": ["mvn", *cmd]}
    print(f"[{stage}] mvn {' '.join(cmd)}", flush=True)
    executable = shutil.which(os.environ.get("MAVEN_CMD", "mvn"))
    if not executable:
        raise ValueError("Maven not found. Install Maven 3.9 and JDK 21 or set MAVEN_CMD")
    # Stream Maven diagnostics to the caller. Only the structured evidence is archived.
    record["exit_code"] = subprocess.run([executable, *cmd], cwd=work, check=False).returncode
    return record


def experiment(work, summary, mutant, original, changed, expected):
    service = mutant.service
    if service != "platform" and not summary["unit_only"]:
        # The real HTTP fixtures launch upstream Spring Boot applications by JAR path.
        upstream = "services/platform-service"
        if service in ("classroom", "maintenance"):
            upstream += ",services/reservation-service"
        if maven(work, summary, "upstream", upstream, "package", "-DskipTests")["exit_code"]:
            raise ValueError("Upstream service packaging failed")

    def run(stage):
        # Empty the module output between runs, including stale XML and compiled classes.
        target_dir = work.resolve() / mutant.module / "target"
        if target_dir.exists():
            if target_dir.resolve() != target_dir:
                raise ValueError("Refusing linked build output in temporary reactor")
            shutil.rmtree(target_dir)
        record = maven(work, summary, stage, mutant.module, "test",
                       "-Dtest=" + summary["test_class"], "-DfailIfNoTests=true")
        if stage == "mutant":
            summary["maven_exit_code"] = record["exit_code"]
        elif record["exit_code"] != 0:
            raise ValueError(f"{stage} must pass before any result is accepted")
        reports = work / mutant.module / "target/surefire-reports"
        tests = read_reports(reports, record)
        if not tests.issuperset(expected):
            raise ValueError(f"{stage}: expected test method(s) missing: {sorted(set(expected) - tests)}")
        if stage != "mutant" and record["failures"]:
            raise ValueError(f"{stage} reported assertion failures")
        print(f"[{stage}] {len(tests)} tests, {len(record['failures'])} assertion failures", flush=True)
        return tests

    target = work / mutant.file
    baseline = run("baseline")
    try:
        target.write_bytes(changed)
        if run("mutant") != baseline:
            raise ValueError("Mutant did not run the baseline test set")
        verdict = classify(summary["stages"]["mutant"], expected)
    finally:
        target.write_bytes(original)
        summary["restored"] = target.read_bytes() == original
        if not summary["restored"] or run("restored") != baseline:
            raise ValueError("Restored source or test set does not match baseline")
    return verdict


def execute(args):
    mutant = MUTANTS[args.target]
    expected = {k: v for k, v in mutant.assertions.items()
                if not args.unit_only or k.startswith("TimeRulesTest.")}
    classes = ",".join(dict.fromkeys(k.split(".")[0] for k in expected))
    source = args.source_root.resolve()
    summary = {
        "id": args.target, "title": mutant.title, "invariant": mutant.invariant,
        "module": mutant.module, "file": mutant.file, "test_class": classes,
        "git_commit": args.git_commit, "build_revision": args.git_commit,
        "unit_only": args.unit_only, "m2_first_only": args.m2_first_only,
        "database": "none" if args.unit_only else "local-postgres" if args.local_postgres else "testcontainers",
        "started_utc": datetime.now(timezone.utc).isoformat(),
        "status": "ERROR", "stages": {}, "maven_exit_code": None,
    }
    try:
        if not re.fullmatch(r"[0-9a-f]{40}([0-9a-f]{24})?", args.git_commit):
            raise ValueError("Supply the full lowercase commit SHA")
        dirty = args.local_postgres
        if (source / ".git").exists():
            sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=source, text=True).strip()
            if sha != args.git_commit:
                raise ValueError("Source HEAD does not match --git-commit")
            dirty |= bool(subprocess.check_output(
                ["git", "status", "--porcelain", "--", "pom.xml", "services", "deploy/postgres", "tests/java"],
                cwd=source))
        summary["revision_check"] = "HEAD" if (source / ".git").exists() else "caller-supplied archive SHA"
        if dirty:
            summary["build_revision"] += "-dirty"
        original = (source / mutant.file).read_bytes()
        changed, summary["edits"] = mutate(original, mutant.edits[:1] if args.m2_first_only else mutant.edits)
        summary["sha256"] = hashlib.sha256(original).hexdigest()
        with tempfile.TemporaryDirectory(prefix="qa-") as folder:
            work = Path(folder)
            copy_reactor(source, work)
            if (work / mutant.file).read_bytes() != original:
                raise ValueError("Target changed during copy")
            verdict = experiment(work, summary, mutant, original, changed, expected)
        prefix = "UNIT_" if args.unit_only else "FIRST_ONLY_" if args.m2_first_only else ""
        summary["status"] = prefix + verdict
        return 0 if verdict == "KILLED" else 1
    except (OSError, ValueError, KeyError, ET.ParseError, subprocess.SubprocessError) as exc:
        summary["reason"] = str(exc)
        return 2
    finally:
        summary["finished_utc"] = datetime.now(timezone.utc).isoformat()
        print(f"[{args.target}] {summary['status']} {summary.get('reason', '')}")
        if args.output_json:
            args.output_json.parent.mkdir(parents=True, exist_ok=True)
            args.output_json.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", choices=sorted(MUTANTS), required=True)
    parser.add_argument("--git-commit", required=True)
    parser.add_argument("--source-root", type=Path, default=ROOT)
    parser.add_argument("--output-json", type=Path)
    parser.add_argument("--unit-only", action="store_true", help="TimeRulesTest only. Not a full matrix result")
    parser.add_argument("--m2-first-only", action="store_true", help="Only mutate the pre-lock self-approval check")
    parser.add_argument("--local-postgres", action="store_true",
                        help="Label a source tree already adapted to local PostgreSQL, not a Testcontainers run")
    args = parser.parse_args()
    if args.unit_only and (args.target != "m1-time-rules" or args.local_postgres):
        parser.error("--unit-only is for m1-time-rules without a database")
    if args.m2_first_only and args.target != "m2-approval-sync":
        parser.error("--m2-first-only requires m2-approval-sync")
    if args.output_json and args.output_json.suffix.lower() != ".json":
        parser.error("--output-json requires a .json filename")
    return execute(args)


if __name__ == "__main__":
    raise SystemExit(main())
