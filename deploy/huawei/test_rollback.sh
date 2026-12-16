#!/usr/bin/env bash
# Offline control-flow test. Never talks to a Docker daemon or a real server.
set -euo pipefail
cd "$(dirname "$0")/../.."
export DEPLOY_ROOT
DEPLOY_ROOT=$(mktemp -d)
trap 'rm -rf -- "$DEPLOY_ROOT"' EXIT
mkdir -p "$DEPLOY_ROOT/staging"
printf 'PUBLIC_URL=https://example.invalid\n' >"$DEPLOY_ROOT/staging/.env"
chmod 600 "$DEPLOY_ROOT/staging/.env"
# The macOS and Git Bash fixtures lack Linux file modes and flock. Only stub those in this fixture.
if [[ $OSTYPE == msys* || $OSTYPE == darwin* ]]; then
    stat() { echo 600; }
    flock() { :; }
    export -f stat flock
fi
docker() {
    if [[ $1 == compose ]]; then
        printf '%s %s\n' "$RELEASE_TAG" "$*" >>"$DEPLOY_ROOT/calls"
        return 0
    fi
    [[ $1 == image && $2 == inspect ]] || return 1
    if [[ $4 == *RepoDigests* ]]; then
        printf '%s@sha256:%064d\n' "${5%:*}" 1
    else
        echo "$TEST_REVISION"
    fi
}
export -f docker
run_release() {
    local dest="$DEPLOY_ROOT/staging/$1"
    mkdir -p "$dest/deploy/huawei"
    printf '%s\n' '[[ $2 == "$TEST_REVISION" ]] && [[ ${UNHEALTHY:-0} == 0 ]]' >"$dest/deploy/huawei/healthcheck.sh"
    bash scripts/deploy-remote.sh staging "$2" "$TEST_REVISION" registry.example.org/team/app ci "$1"
}
export TEST_REVISION
first=$(printf '%040d' 1)
second=$(printf '%040d' 2)
TEST_REVISION=$first
run_release 1-1 v0.1.0
if bash scripts/rollback.sh staging; then exit 1; fi
TEST_REVISION=$second
run_release 2-1 v0.1.1
TEST_REVISION=$first
bash scripts/rollback.sh staging
grep -F 'v0.1.0 compose' "$DEPLOY_ROOT/calls" | grep -F '/1-1/images.yaml pull'
if bash scripts/rollback.sh staging v9.9.9; then exit 1; fi
TEST_REVISION=$second
export UNHEALTHY=1
if run_release 3-1 v0.1.2; then exit 1; fi
unset UNHEALTHY
tail -1 "$DEPLOY_ROOT/staging/history.log" | grep -F 'failed v0.1.2'
TEST_REVISION=$first
bash scripts/rollback.sh staging
tail -1 "$DEPLOY_ROOT/staging/history.log" | grep -F "success v0.1.0 $first"
echo 'PASS offline rollback selection, digest lock and failed health handling'
