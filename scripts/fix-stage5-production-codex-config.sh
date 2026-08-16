#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

mode=${1:-}
if [[ $mode != --check && $mode != --plan && $mode != --run ]]; then
  printf 'usage: %s --check|--plan|--run\n' "$0" >&2
  exit 2
fi

CONFIG_ROOT=/etc/agent-gateway
STACK_ENV=$CONFIG_ROOT/stack.env
COMPOSE_FILE=$CONFIG_ROOT/compose.yaml
CODEX_CONFIG=$CONFIG_ROOT/codex.toml
HEALTH_URL=http://127.0.0.1:18080

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

[[ $(id -un) == zhangxueyou ]] || fail MAINTAINER_IDENTITY_REQUIRED
for file in "$STACK_ENV" "$COMPOSE_FILE" "$CODEX_CONFIG"; do
  sudo test -r "$file" || fail PRODUCTION_CODEX_CONFIG_UNAVAILABLE
done
if sudo grep -Eq '^model = "replace-me"$' "$CODEX_CONFIG"; then
  model_state=placeholder
elif sudo grep -Eq '^model = "[^"[:space:]]+"$' "$CODEX_CONFIG"; then
  model_state=configured
else
  model_state=invalid
fi

if [[ $mode == --check ]]; then
  printf 'PASS stage5_codex_config_check model_state=%s\n' "$model_state"
  exit 0
fi

if [[ $mode == --plan ]]; then
  cat <<EOF
target=$CODEX_CONFIG
current_model_state=$model_state
credential_action=none
database_action=none
scholaraio_action=none
gateway_action=update model and recreate Gateway only when new Gateway is active
acceptance=$HEALTH_URL/health/ready, upstream 2xx metrics, and /retry smoke
rollback=restore timestamped codex.toml backup and recreate Gateway
EOF
  exit 0
fi

sudo -v
read -rp 'CODEX_MODEL [gpt-5.6-terra]: ' codex_model
codex_model=${codex_model:-gpt-5.6-terra}
[[ $codex_model =~ ^[A-Za-z0-9._-]+$ ]] || fail CODEX_MODEL_INVALID

timestamp=$(date -u +%Y%m%dT%H%M%SZ)
backup=$CODEX_CONFIG.before-model-fix-$timestamp
temporary=$(mktemp /tmp/agent-gateway-codex-config.XXXXXX)
trap 'rm -f "$temporary"; unset codex_model' EXIT
sudo cp -a "$CODEX_CONFIG" "$backup"
sudo awk -v model="$codex_model" '
BEGIN { replaced = 0 }
/^model = / { print "model = \"" model "\""; replaced = 1; next }
{ print }
END { if (!replaced) exit 1 }
' "$CODEX_CONFIG" >"$temporary"
grep -Eq '^model = "[^"[:space:]]+"$' "$temporary" || fail CODEX_MODEL_RENDER_FAILED
! grep -Eq '^model = "replace-me"$' "$temporary" || fail CODEX_MODEL_PLACEHOLDER_REJECTED
sudo install -o root -g aiagent -m 0640 "$temporary" "$CODEX_CONFIG"

old_consumer_state=$(systemctl is-active ai-agent.service 2>/dev/null || true)
new_gateway_state=$(systemctl is-active agent-gateway-compose.service 2>/dev/null || true)
if [[ $old_consumer_state == active && $new_gateway_state == active ]]; then
  sudo install -o root -g aiagent -m 0640 "$backup" "$CODEX_CONFIG"
  fail CONSUMER_OVERLAP_DETECTED
fi
if [[ $old_consumer_state == active ]]; then
  printf 'PASS stage5_codex_config_prepared backup=%s\n' "$backup"
  printf 'NEXT cutover-stage5-production.sh --check/--plan/--run cutover\n'
  exit 0
fi
[[ $new_gateway_state == active ]] || fail NO_PRODUCTION_CONSUMER_ACTIVE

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

recreate_gateway
for attempt in $(seq 1 60); do
  if curl --fail --silent --show-error "$HEALTH_URL/health/ready" >/dev/null; then
    printf 'PASS stage5_codex_config_fixed backup=%s\n' "$backup"
    printf 'NEXT Feishu /retry then inspect /metrics upstream responses2xx\n'
    exit 0
  fi
  sleep 2
done
sudo install -o root -g aiagent -m 0640 "$backup" "$CODEX_CONFIG"
recreate_gateway || true
fail STAGE5_CODEX_CONFIG_READY_TIMEOUT
