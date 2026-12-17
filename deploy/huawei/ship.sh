#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $DEPLOY_ENV == production || $DEPLOY_ENV == staging ]]
[[ $SSH_USER =~ ^[a-z_][a-z0-9_-]*$ && $SSH_HOST =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]]
[[ $IMAGE_PREFIX =~ ^[a-z0-9.-]+/[a-z0-9_-]+/[a-z0-9_-]+$ ]]
[[ $GITHUB_ACTOR =~ ^[a-zA-Z0-9_-]+$ ]]
if [[ $DEPLOY_ENV == staging ]]; then
    [[ $RELEASE_TAG == "$GITHUB_SHA" ]]
    test "$(git ls-remote origin refs/heads/main | cut -f1)" = "$GITHUB_SHA"
else
    [[ $RELEASE_TAG =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]
fi
id=$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT
dir=/opt/campus-resource-platform/$DEPLOY_ENV/$id
key=$(mktemp)
hosts=$(mktemp)
trap 'rm -f "$key" "$hosts"' EXIT
printf '%s\n' "${SSH_KEY:?}" > "$key"
printf '%s\n' "${SSH_KNOWN_HOSTS:?}" > "$hosts"
unset SSH_KEY
remote=(ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o IdentitiesOnly=yes
    -o UserKnownHostsFile="$hosts" -i "$key" "$SSH_USER@$SSH_HOST")
git archive HEAD deploy/huawei scripts/{deploy-remote.sh,rollback.sh,smoke-integrated.py} |
    "${remote[@]}" "umask 077 && mkdir '$dir' && tar -xf - -C '$dir' && chmod 644 '$dir/deploy/huawei/nginx.conf'"
"${remote[@]}" "bash '$dir/scripts/deploy-remote.sh' '$DEPLOY_ENV' '$RELEASE_TAG' '$GITHUB_SHA' '$IMAGE_PREFIX' '$GITHUB_ACTOR' '$id'"
python3 scripts/smoke-integrated.py --base-url "${PUBLIC_URL:?}" --expected-commit "$GITHUB_SHA"
