#!/usr/bin/env bash
# Local dedicated Compose project. Never removes volumes.
set -euo pipefail
cd "$(dirname "$0")/.."
export COMPOSE_PROJECT_NAME=campus-rehearsal WEB_PORT=18084
export CAMPUS_CORS_ORIGINS=http://127.0.0.1:18084 M1_AUDIT_DISPATCH_ENABLED=true
unset COMPOSE_FILE ROLE4_EXPECTED_SHAS DEV_SEED_PASSWORD
if [[ ${1:-} == stop ]]; then docker compose down; exit; fi
[[ -z $(git status --porcelain) ]] || { echo "Commit or isolate local changes before rehearsal"; exit 1; }
docker info >/dev/null
bash scripts/init-env.sh
export GIT_COMMIT="$(git rev-parse HEAD)" BUILD_TIME="$(date -u +%FT%TZ)"
docker compose up -d --build --wait --wait-timeout 360
python3 scripts/smoke-integrated.py --base-url "$CAMPUS_CORS_ORIGINS" --expected-commit "$GIT_COMMIT"
python3 scripts/check-database.py --integrated
echo "$CAMPUS_CORS_ORIGINS"
if [[ ${1:-} == e2e ]]; then
  pnpm install --frozen-lockfile
  pnpm --filter @campus/web exec playwright install chromium
  RUN_INTEGRATED_E2E=1 ROLE4_E2E_ORIGIN="$CAMPUS_CORS_ORIGINS" pnpm --filter @campus/web exec playwright test --config=e2e integrated-cross-module.spec.ts --workers=1 --reporter=list
  python3 scripts/check-database.py --integrated
fi
