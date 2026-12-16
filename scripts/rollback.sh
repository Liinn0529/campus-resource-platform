#!/usr/bin/env bash
set -euo pipefail
exec bash "$(dirname "$0")/deploy-remote.sh" "${1:?staging or production}" --rollback "${2:-}"
