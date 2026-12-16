#!/usr/bin/env bash
# Run from a release bundle on the destination host.
set -euo pipefail
umask 077
env_name=${1:?staging or production}
[[ $env_name == staging || $env_name == production ]] || exit 2
root=${DEPLOY_ROOT:-/opt/campus-resource-platform}/$env_name
cd "$root"
[[ $(stat -c %a .env) == 600 && -O .env ]] || { echo 'Check .env ownership/mode'; exit 2; }
exec 9>.release.lock
flock -n 9 || { echo 'Deployment already in progress'; exit 1; }
touch history.log
action=deploy
if [[ ${2:-} == --rollback ]]; then
    action=rollback
    target=${3:-}
    record=$(awk -v target="$target" '
        $2 == "failed" || $2 == "started" { failed=1 }
        $2 == "success" { tags[++n]=$3; records[$3]=$0; failed=0 }
        END {
            if (!target && failed) target=tags[n]
            if (!target) for(i=n-1;i>0;i--) if(tags[i]!=tags[n]) { target=tags[i]; break }
            print records[target]
        }' history.log)
    [[ -n $record ]] || { echo 'No matching successful release'; exit 1; }
    read -r _ _ RELEASE_TAG SHA IMAGE_PREFIX _ _ bundle <<< "$record"
    operator=$(id -un)
else
    RELEASE_TAG=${2:?image tag}
    SHA=${3:?commit}
    IMAGE_PREFIX=${4:?registry prefix}
    operator=${5:?operator}
    [[ $operator =~ ^[a-zA-Z0-9_-]+$ ]]
    bundle=${6:?bundle}
fi
[[ $SHA =~ ^[a-f0-9]{40}$ && $bundle =~ ^[0-9]+-[0-9]+$ ]]
[[ $IMAGE_PREFIX =~ ^[a-z0-9.-]+/[a-z0-9_-]+/[a-z0-9_-]+$ ]]
[[ $RELEASE_TAG =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ || ( $env_name == staging && $RELEASE_TAG == "$SHA" ) ]]
export RELEASE_TAG IMAGE_PREFIX
dir=$root/$bundle
origin=$(sed -n 's/^PUBLIC_URL=//p' .env)
[[ $origin =~ ^https://[a-zA-Z0-9.-]+$ ]]
compose=(docker compose --env-file "$root/.env" -p "campus-$env_name" -f "$dir/deploy/huawei/docker-compose.prod.yml")
lock=$dir/images.yaml
log() {
    printf '%s %s %s %s %s %s %s %s\n' "$(date -u +%FT%TZ)" "$1" "$RELEASE_TAG" "$SHA" "$IMAGE_PREFIX" "$operator" "$action" "$bundle" >>history.log
}
trap 'log failed' ERR
log started
if [[ $action == deploy ]]; then
    if [[ -e $lock ]]; then echo 'Use a new release directory'; log failed; exit 1; fi
    "${compose[@]}" config -q
    "${compose[@]}" pull
    echo 'services:' >"$lock"
    for service in platform-service reservation-service classroom-service maintenance-service web nginx; do
        repo=$IMAGE_PREFIX-$service
        image=$repo:$RELEASE_TAG
        if [[ $service == nginx ]]; then
            image=nginx:stable-alpine
            repo=nginx
        else
            revision=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")
            if [[ $revision != "$SHA" ]]; then echo "Wrong revision: $service"; log failed; exit 1; fi
        fi
        digest=$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$image" |
            awk -F@ -v repo="$repo" '$1==repo || (repo=="nginx" && $1=="docker.io/library/nginx") {print $2; exit}')
        if [[ ! $digest =~ ^sha256:[0-9a-f]{64}$ ]]; then log failed; exit 1; fi
        printf '  %s:\n    image: %s@%s\n' "$service" "$repo" "$digest" >>"$lock"
    done
fi
compose+=(-f "$lock")
if [[ $action == rollback ]]; then "${compose[@]}" pull; fi
"${compose[@]}" up -d --no-build --wait --wait-timeout 300
bash "$dir/deploy/huawei/healthcheck.sh" "$origin" "$SHA"
log success
echo "$action verified $RELEASE_TAG $SHA"
