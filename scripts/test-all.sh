#!/usr/bin/env bash
# Usage: scripts/test-all.sh [--full|--core|--preflight M1_ROOT D_ROOT M23_ROOT]
# Full acceptance requires an already-running, disposable, isolated local stack.
set -euo pipefail
cd "$(dirname "$0")/.."
export PYTHONDONTWRITEBYTECODE=1
PY=${PYTHON:-python3}
mode=${1:---full}
case "$mode" in
  --preflight) [[ $# == 4 ]] || { echo "Need member1, member2, member3 roots" >&2; exit 2; }
    roots=(--member1-root "$2" --member2-root "$3" --member3-root "$4") ;;
  --full|--core) [[ $# -le 1 ]] || exit 2; roots=() ;;
  *) echo "Usage: $0 [--full|--core|--preflight M1_ROOT D_ROOT M23_ROOT]" >&2; exit 2 ;;
esac
echo '== White space, QA regressions and cross-service contracts =='
git diff --check
git diff --cached --check
"$PY" -B -m unittest discover -s tests/qa -p 'test_*.py'
"$PY" -B scripts/check-contracts.py "${roots[@]}"
"$PY" -B tests/qa/test_contracts_actions.py "${roots[@]}"
if [[ "$mode" == --preflight ]]; then
  echo 'PASS: static cross-branch preflight only. No integration or CI verdict.'
  exit 0
fi
if [[ "$mode" == --full && ${RUN_INTEGRATED_E2E:-0} != 1 ]]; then
  echo 'Full acceptance writes test records. Prepare an isolated local stack (docs/review/integrated-e2e.md), set RUN_INTEGRATED_E2E=1, or select --core for build checks only.' >&2
  exit 2
fi
echo '== Backend with real PostgreSQL Testcontainers =='
bash scripts/test-backend.sh
echo '== Web =='
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm build
if [[ "$mode" == --core ]]; then
  echo 'PASS: core suite only. DB state, browser E2E and mutations excluded.'
  exit 0
fi
[[ -z ${ROLE4_EXPECTED_SHAS:-} ]] || { echo 'Full acceptance requires one integrated revision' >&2; exit 2; }
# Use the same isolated project for the browser, the gateway and the SQL probes.
export COMPOSE_PROJECT_NAME=${COMPOSE_PROJECT_NAME:-campus-role4-e2e}
export GIT_COMMIT=$(git rev-parse HEAD)
export BUILD_TIME=${BUILD_TIME:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}
echo "== End-to-end workflow and receipts for $COMPOSE_PROJECT_NAME =="
docker compose exec -T postgres pg_isready -U postgres -d campus_resource
pnpm --filter @campus/web exec playwright test --config=e2e integrated-cross-module.spec.ts --workers=1 --reporter=list
"$PY" -B scripts/check-database.py --integrated
echo '== Runtime guard mutations =='
sha=$(git rev-parse HEAD)
for t in d-rbac d-audit m1-time-rules m1-room-lock m1-lifecycle m2-approval-sync m3-maintenance-sync; do
  "$PY" -B scripts/run-mutation-matrix.py --target "$t" --git-commit "$sha" --output-json "target/mutation/$t.json"
done
echo 'PASS: complete local suite'
