#!/usr/bin/env bash
set -euo pipefail
exec python3 "$(dirname "$0")/../../scripts/smoke-integrated.py" \
  --base-url "${1:?HTTPS origin}" --expected-commit "${2:?revision}"
