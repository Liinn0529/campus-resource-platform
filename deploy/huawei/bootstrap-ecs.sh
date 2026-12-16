#!/usr/bin/env bash
# Ubuntu 24.04 LTS. Run once as root on a dedicated, approved ECS.
set -euo pipefail
: "${1:?existing deployment account required}"
id "$1" >/dev/null
apt-get update
apt-get install -y docker.io docker-compose-v2 python3 ca-certificates util-linux
systemctl enable --now docker
docker compose version
usermod -aG docker "$1"
install -d -m 700 -o "$1" /opt/campus-resource-platform/{staging,production}
