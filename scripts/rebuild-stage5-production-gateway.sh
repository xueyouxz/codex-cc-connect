#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

mode=${1:-}
if [[ $mode != --check && $mode != --plan && $mode != --run ]]; then
  printf 'usage: %s --check|--plan|--run\n' "$0" >&2
  exit 2
fi

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
# shellcheck source=lib/platform.sh
source "$ROOT/scripts/lib/platform.sh"
STACK_ENV=/etc/agent-gateway/stack.env
COMPOSE_FILE=/etc/agent-gateway/compose.yaml
GATEWAY_ENV=/etc/agent-gateway/gateway.env
HEALTH_URL=http://127.0.0.1:18080
SOURCE_HASH=$(
  {
    platform_sha256 "$ROOT/package.json"
    platform_sha256 "$ROOT/package-lock.json"
    while IFS= read -r -d '' file; do
      platform_sha256 "$file"
    done < <(find "$ROOT/src/agent_gateway" -type f -print0 | sort -z)
  } | platform_sha256 /dev/stdin | cut -c1-12
)
IMAGE=localhost/agent-gateway:stage5-hotfix-$SOURCE_HASH

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

stack_value() {
  sudo sed -n "s/^$1=//p" "$STACK_ENV" | tail -n 1
}

[[ $(id -un) == zhangxueyou ]] || fail MAINTAINER_IDENTITY_REQUIRED
bash "$ROOT/scripts/prepare-gateway-node-dependencies.sh" --check >/dev/null
sudo test -r "$STACK_ENV" || fail PRODUCTION_STACK_ENV_UNAVAILABLE
sudo test -r "$COMPOSE_FILE" || fail PRODUCTION_COMPOSE_FILE_UNAVAILABLE
sudo test -r "$GATEWAY_ENV" || fail PRODUCTION_GATEWAY_ENV_UNAVAILABLE
[[ $(stack_value COMPOSE_PROJECT_NAME) == codex-cc-connect ]] || fail PRODUCTION_COMPOSE_PROJECT_MISMATCH
[[ $(sudo sed -n 's/^FEISHU_CONNECTION_ENABLED=//p' "$GATEWAY_ENV" | tail -n 1) == true ]] || fail PRODUCTION_FEISHU_NOT_ENABLED
[[ $(sudo sed -n 's/^TEST_INGRESS_ENABLED=//p' "$GATEWAY_ENV" | tail -n 1) == false ]] || fail PRODUCTION_TEST_INGRESS_ENABLED

if [[ $mode == --check ]]; then
  printf 'PASS stage5_gateway_hotfix_check image=%s\n' "$IMAGE"
  exit 0
fi

if [[ $mode == --plan ]]; then
  cat <<EOF
target_image=$IMAGE
compose_project=codex-cc-connect
service=agent-gateway
database_action=none
credential_action=none
scholaraio_action=none
production_consumer_action=recreate new Gateway container only; old ai-agent.service remains inactive
acceptance=$HEALTH_URL/health/ready, real Feishu Codex retry, and /metrics sanitized upstream error plus request-shape fields
rollback=restore stack.env backup and recreate previous Gateway image; if replies still fail, run cutover-stage5-production.sh --run rollback
EOF
  exit 0
fi

sudo -v
old_consumer_state=$(systemctl is-active ai-agent.service 2>/dev/null || true)
new_gateway_state=$(systemctl is-active agent-gateway-compose.service 2>/dev/null || true)
if [[ $old_consumer_state == active && $new_gateway_state == active ]]; then
  fail CONSUMER_OVERLAP_DETECTED
fi
if [[ $old_consumer_state != active && $new_gateway_state != active ]]; then
  fail NO_PRODUCTION_CONSUMER_ACTIVE
fi

archive=$(mktemp /tmp/agent-gateway-stage5-hotfix.XXXXXX.tar)
stack_temp=$(mktemp /tmp/agent-gateway-stage5-stack.XXXXXX)
timestamp=$(date -u +%Y%m%dT%H%M%SZ)
stack_backup=$STACK_ENV.hotfix-$timestamp
trap 'rm -f "$archive" "$stack_temp"' EXIT

tar -C "$ROOT" -cf "$archive" \
  package.json package-lock.json node_modules src/agent_gateway \
  containers/gateway.Containerfile containers/gateway/gateway-healthcheck \
  scripts/validate-stage1-contracts.sh
chmod 0644 "$archive"
(
  cd /tmp
  sudo -u aiagent /bin/bash -c '
    set -Eeuo pipefail
    export HOME=/home/aiagent XDG_RUNTIME_DIR=/run/user/1036
    export DOCKER_HOST=unix:///run/user/1036/podman/podman.sock
    build_root=/lv_home/ai-agent/build/agent-gateway-stage5-hotfix
    rm -rf -- "$build_root"
    mkdir -p "$build_root"
    tar -C "$build_root" -xf "$1"
    podman build --pull=false --file "$build_root/containers/gateway.Containerfile" --tag "$2" "$build_root"
    podman run --rm "$2" node -e "import(\"@larksuiteoapi/node-sdk\").then((sdk) => { if (!sdk.Client || !sdk.WSClient) process.exit(1); })"
  ' bash "$archive" "$IMAGE"
)

sudo cp -a "$STACK_ENV" "$stack_backup"
sudo awk -v image="$IMAGE" '
BEGIN { replaced = 0 }
/^GATEWAY_IMAGE=/ { print "GATEWAY_IMAGE=" image; replaced = 1; next }
{ print }
END { if (!replaced) print "GATEWAY_IMAGE=" image }
' "$STACK_ENV" >"$stack_temp"
sudo install -o root -g aiagent -m 0640 "$stack_temp" "$STACK_ENV"

recreate_gateway() {
  (
    cd /tmp
    sudo -u aiagent env \
      HOME=/home/aiagent XDG_RUNTIME_DIR=/run/user/1036 \
      DOCKER_HOST=unix:///run/user/1036/podman/podman.sock \
      /usr/bin/docker compose --env-file "$STACK_ENV" -f "$COMPOSE_FILE" \
      up -d --no-deps --force-recreate agent-gateway
  )
}

if [[ $old_consumer_state == active ]]; then
  printf 'PASS stage5_gateway_hotfix_prepared image=%s stack_backup=%s\n' "$IMAGE" "$stack_backup"
  printf 'NEXT cutover-stage5-production.sh --check/--plan/--run cutover\n'
  exit 0
fi

if ! recreate_gateway; then
  sudo install -o root -g aiagent -m 0640 "$stack_backup" "$STACK_ENV"
  recreate_gateway || true
  fail STAGE5_GATEWAY_HOTFIX_RECREATE_FAILED
fi
for attempt in $(seq 1 60); do
  if curl --fail --silent --show-error "$HEALTH_URL/health/ready" >/dev/null; then
    printf 'PASS stage5_gateway_hotfix image=%s stack_backup=%s\n' "$IMAGE" "$stack_backup"
    printf 'NEXT real_feishu_smoke=/new,/projects,/status,one Codex task\n'
    exit 0
  fi
  sleep 2
done
sudo install -o root -g aiagent -m 0640 "$stack_backup" "$STACK_ENV"
recreate_gateway || true
fail STAGE5_GATEWAY_HOTFIX_READY_TIMEOUT
