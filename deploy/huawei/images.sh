#!/usr/bin/env bash
set -euo pipefail
sha=$(git rev-parse HEAD)
built=$(date -u +%FT%TZ)
prefix=${IMAGE_PREFIX:-campus}
tag=${RELEASE_TAG:-$sha}
[[ $tag == "$sha" || $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]
for service in platform-service reservation-service classroom-service maintenance-service web; do
    dockerfile=services/Dockerfile
    if [[ $service == web ]]; then dockerfile=apps/web/Dockerfile; fi
    image=$prefix-$service:$tag
    docker build -f "$dockerfile" --label "org.opencontainers.image.revision=$sha" \
        --build-arg SERVICE_NAME="$service" --build-arg GIT_COMMIT="$sha" \
        --build-arg BUILD_TIME="$built" -t "$image" .
    if [[ ${1:-} == push ]]; then docker push "$image"; fi
done
