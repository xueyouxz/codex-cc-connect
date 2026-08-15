#!/usr/bin/env bash
set -Eeuo pipefail

if [[ ${1:-} != --run ]]; then
  printf 'usage: %s --run\n' "$0" >&2
  exit 2
fi

if [[ $(id -un) != zhangxueyou ]]; then
  printf '%s\n' '必须以 zhangxueyou 执行此脚本。' >&2
  exit 2
fi

GATEWAY_ENV=/etc/agent-gateway/gateway-test.env
NETWORK=codex-cc-connect-test_control

POSTGRES_IP=$(
  cd /tmp
  sudo -n -u aiagent /bin/bash -c '
set -Eeuo pipefail
export HOME=/home/aiagent
export XDG_RUNTIME_DIR=/run/user/1036
export DOCKER_HOST=unix:///run/user/1036/podman/podman.sock
container_id=$(/usr/bin/docker compose \
  --env-file /etc/agent-gateway/stack-test.env \
  -f /etc/agent-gateway/compose.yaml \
  -f /lv_home/ai-agent/build/stage2-podman34.override.yaml \
  ps -q postgres)
test -n "$container_id"
podman inspect "$container_id" \
  --format "{{with index .NetworkSettings.Networks \"codex-cc-connect-test_control\"}}{{.IPAddress}}{{end}}"
'
)

if [[ ! $POSTGRES_IP =~ ^10\.253\.61\.[0-9]+$ ]]; then
  printf 'unexpected postgres control address\n' >&2
  exit 1
fi

temp_file=$(mktemp)
trap 'rm -f "$temp_file"' EXIT

sudo -n awk -v database_host="$POSTGRES_IP" '
BEGIN { replaced = 0 }
/^DATABASE_HOST=/ {
  print "DATABASE_HOST=" database_host
  replaced = 1
  next
}
{ print }
END {
  if (!replaced) print "DATABASE_HOST=" database_host
}
' "$GATEWAY_ENV" >"$temp_file"

sudo -n install \
  --owner=root \
  --group=aiagent \
  --mode=0640 \
  "$temp_file" \
  "$GATEWAY_ENV"

printf 'PASS stage2_database_host_updated\n'
