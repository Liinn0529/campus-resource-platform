"""Read-only client checks. A receipt does not prove device identity or user data."""
import argparse
import contextlib
import datetime
import io
import json
import runpy
from pathlib import Path

check = runpy.run_path(str(Path(__file__).with_name("smoke-integrated.py")))["check"]
p = argparse.ArgumentParser()
p.add_argument("origin")
p.add_argument("sha")
p.add_argument("device", choices=list("ABCDEF"))
args = p.parse_args()
with contextlib.redirect_stdout(io.StringIO()):
    check(args.origin, args.sha)
print(json.dumps(dict(client=args.device, utc=datetime.datetime.now(datetime.timezone.utc).isoformat(),
                      origin=args.origin.rstrip("/"), revision=args.sha, health="UP",
                      web_and_four_services="matched", shared_booking="pending")))
