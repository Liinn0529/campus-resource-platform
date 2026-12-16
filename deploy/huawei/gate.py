"""Fail closed on credential markers, absent reports or inadequate line coverage."""
import os
import re
import subprocess
import sys
from pathlib import Path
from xml.etree import ElementTree

SERVICES = ("platform", "reservation", "classroom", "maintenance")


def scan():
    markers = re.compile(rb"-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|"
                         rb"eyJ[a-zA-Z0-9_-]{10,}\.[\w-]{10,}\.[\w-]{10,}|"
                         rb"gh[pousr]_[a-zA-Z0-9]{36,}|AKIA[A-Z0-9]{16}")
    files = subprocess.check_output(["git", "ls-files", "-z"]).split(b"\0")
    hits = []
    for name in filter(None, files):
        path = Path(os.fsdecode(name))
        if path.is_symlink():
            continue
        if (path.name in (".env", "id_rsa", "id_ed25519")
                or path.suffix in (".key", ".pem", ".pfx", ".p12")
                or markers.search(path.read_bytes())):
            hits.append(str(path))
    if hits:
        raise ValueError(f"Review possible credentials in {hits}")


def coverage(root):
    rows = ["| Service | Line | Branch |", "|---|---:|---:|"]
    failed = []
    for name in SERVICES:
        report = root / f"{name}-service/target/site/jacoco/jacoco.xml"
        counts = {c.get("type"): c for c in ElementTree.parse(report).findall("counter")}
        rates = []
        for key in ("LINE", "BRANCH"):
            counter = counts[key]
            covered, missed = int(counter.attrib["covered"]), int(counter.attrib["missed"])
            if min(covered, missed) < 0 or covered + missed == 0:
                raise ValueError(f"Empty or invalid {key} coverage for {name}")
            rates.append(covered / (covered + missed))
        rows.append(f"| {name} | {rates[0]:.2%} | {rates[1]:.2%} |")
        if rates[0] < 0.60:
            failed.append(name)
    summary = "\n".join(rows) + "\n"
    print(summary)
    if os.getenv("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as stream:
            stream.write(summary)
    if failed:
        raise ValueError(f"Line coverage below 60%: {failed}")


if __name__ == "__main__":
    if sys.argv[1:] == ["scan"]:
        scan()
    elif sys.argv[1:] == ["coverage"]:
        coverage(Path("artifacts/services"))
    else:
        sys.exit("usage: gate.py scan|coverage")
