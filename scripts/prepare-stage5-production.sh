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
CONFIG_ROOT=/etc/agent-gateway
LIBEXEC=/usr/local/libexec/agent-gateway
IMAGE=localhost/agent-gateway:stage5-candidate
STACK_ENV=$CONFIG_ROOT/stack.env
GATEWAY_ENV=$CONFIG_ROOT/gateway.env
POSTGRES_ENV=$CONFIG_ROOT/postgres.env
OPERATIONS_ENV=$CONFIG_ROOT/operations.env
BACKUP_ROOT=/lv_home/ai-agent/backups

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

[[ $(id -un) == zhangxueyou ]] || fail MAINTAINER_IDENTITY_REQUIRED
bash "$ROOT/scripts/prepare-gateway-node-dependencies.sh" --check >/dev/null
for file in \
  deploy/compose.example.yaml \
  deploy/codex-config.example.toml \
  deploy/scholaraio-config.example.yaml \
  deploy/operations.env.example \
  deploy/systemd/agent-gateway-compose.service \
  scripts/gateway-stack.sh; do
  [[ -r $ROOT/$file ]] || fail PRODUCTION_SOURCE_FILE_UNAVAILABLE
done

if [[ $mode == --check ]]; then
  printf 'PASS stage5_production_prepare_check\n'
  exit 0
fi

if [[ $mode == --plan ]]; then
  cat <<EOF
target_image=$IMAGE
config_root=$CONFIG_ROOT
runtime_root=$LIBEXEC
backup_root=$BACKUP_ROOT/stage5-config-<timestamp>
systemd_unit=/etc/systemd/system/agent-gateway-compose.service
production_consumer_action=none
production_feishu_connection_action=none
impact=build candidate image and install inactive production configuration
acceptance=compose config, image SDK import, file ownership and unit syntax
rollback=restore timestamped configuration backup; remove newly installed inactive files
EOF
  exit 0
fi

sudo -v
[[ $(systemctl is-active ai-agent.service) == active ]] || fail PRODUCTION_CONSUMER_NOT_ACTIVE
[[ $(systemctl is-enabled ai-agent.service) == enabled ]] || fail PRODUCTION_CONSUMER_NOT_ENABLED
[[ $(systemctl is-active agent-gateway-compose.service 2>/dev/null || true) != active ]] || fail NEW_GATEWAY_ALREADY_ACTIVE
sudo test -r "$CONFIG_ROOT/provider.env" || fail PROVIDER_ENV_UNAVAILABLE

read -rsp 'FEISHU_APP_ID: ' feishu_app_id
printf '\n'
read -rsp 'FEISHU_APP_SECRET: ' feishu_app_secret
printf '\n'
[[ -n $feishu_app_id ]] || fail FEISHU_APP_ID_EMPTY
[[ -n $feishu_app_secret ]] || fail FEISHU_APP_SECRET_EMPTY
read -rp 'CODEX_MODEL [gpt-5.6-terra]: ' codex_model
codex_model=${codex_model:-gpt-5.6-terra}
[[ $codex_model =~ ^[A-Za-z0-9._-]+$ ]] || fail CODEX_MODEL_INVALID
database_credential=$(openssl rand -base64 36 | tr -d '\n')
routing_key=$(openssl rand -base64 32 | tr -d '\n')
timestamp=$(date -u +%Y%m%dT%H%M%SZ)
backup_dir=$BACKUP_ROOT/stage5-config-$timestamp
archive=$(mktemp /tmp/agent-gateway-stage5.XXXXXX.tar)
work=$(mktemp -d /tmp/agent-gateway-stage5-config.XXXXXX)
trap 'rm -f "$archive"; rm -rf "$work"; unset feishu_app_id feishu_app_secret codex_model database_credential routing_key' EXIT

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
    build_root=/lv_home/ai-agent/build/agent-gateway-stage5-candidate
    rm -rf -- "$build_root"
    mkdir -p "$build_root"
    tar -C "$build_root" -xf "$1"
    podman build --pull=false --file "$build_root/containers/gateway.Containerfile" --tag "$2" "$build_root"
    podman run --rm "$2" node -e "import(\"@larksuiteoapi/node-sdk\").then((sdk) => { if (!sdk.Client || !sdk.WSClient) process.exit(1); })"
  ' bash "$archive" "$IMAGE"
)

cat >"$work/stack.env" <<EOF
COMPOSE_PROJECT_NAME=codex-cc-connect
GATEWAY_ENV_FILE=$GATEWAY_ENV
PROVIDER_ENV_FILE=$CONFIG_ROOT/provider.env
POSTGRES_ENV_FILE=$POSTGRES_ENV
GATEWAY_IMAGE=$IMAGE
POSTGRES_IMAGE=docker.io/library/postgres:17
POSTGRES_DATA_ROOT=/lv_home/ai-agent/postgres
SCHOLARAIO_ROOT=/lv_home/ai-agent/scholaraio
CODEX_NPM_ROOT=/lv_home/ai-agent/codex-npm
CODEX_HOME_ROOT=/lv_home/ai-agent/codex-home
SCHOLARAIO_CONFIG_FILE=$CONFIG_ROOT/scholaraio.yaml
CODEX_CONFIG_FILE=$CONFIG_ROOT/codex.toml
MAX_CONCURRENT_CODEX_PROCESSES=2
MAX_QUEUED_JOBS=20
GATEWAY_HEALTH_PORT=18080
GATEWAY_MEMORY_LIMIT=32g
GATEWAY_PIDS_LIMIT=2048
EOF
cat >"$work/gateway.env" <<EOF
FEISHU_CONNECTION_ENABLED=true
FEISHU_APP_ID=${feishu_app_id}
FEISHU_APP_SECRET=${feishu_app_secret}
FEISHU_ROUTING_KEY=${routing_key}
TEST_INGRESS_ENABLED=false
DATABASE_HOST=postgres
DATABASE_PORT=5432
DATABASE_NAME=agent_gateway
DATABASE_USER=aiagent
DATABASE_PASSWORD=${database_credential}
CODEX_BIN=/opt/codex/bin/codex
CODEX_HOME=/data/codex-home
SCHOLARAIO_ROOT=/srv/scholaraio
SCHOLARAIO_CONFIG=/etc/agent-gateway/scholaraio.yaml
CODEX_PROVIDER_BRIDGE_ENABLED=true
CODEX_PROVIDER_ID=zjutvis
CODEX_PROVIDER_UPSTREAM_URL=https://api.zjutvis.cn/v1
CODEX_PROVIDER_BRIDGE_PORT=18081
JOB_TIMEOUT_SECONDS=300
MAX_MESSAGE_CHARACTERS=4000
EOF
cat >"$work/postgres.env" <<EOF
POSTGRES_DB=agent_gateway
POSTGRES_USER=aiagent
POSTGRES_PASSWORD=${database_credential}
EOF
awk -v model="$codex_model" '
/^model = / { print "model = \"" model "\""; next }
{ print }
' "$ROOT/deploy/codex-config.example.toml" >"$work/codex.toml"
grep -Eq '^model = "[^"[:space:]]+"$' "$work/codex.toml" || fail CODEX_MODEL_RENDER_FAILED
! grep -Eq '^model = "replace-me"$' "$work/codex.toml" || fail CODEX_MODEL_PLACEHOLDER_REJECTED

sudo install -d -o root -g aiagent -m 0750 "$CONFIG_ROOT" "$LIBEXEC" "$backup_dir"
for target in "$STACK_ENV" "$GATEWAY_ENV" "$POSTGRES_ENV" "$OPERATIONS_ENV" \
  "$CONFIG_ROOT/compose.yaml" "$CONFIG_ROOT/codex.toml" "$CONFIG_ROOT/scholaraio.yaml" \
  /etc/systemd/system/agent-gateway-compose.service; do
  if sudo test -e "$target"; then
    sudo cp -a "$target" "$backup_dir/$(basename "$target")"
  fi
done
sudo install -o root -g aiagent -m 0640 "$work/stack.env" "$STACK_ENV"
sudo install -o root -g aiagent -m 0640 "$work/gateway.env" "$GATEWAY_ENV"
sudo install -o root -g aiagent -m 0640 "$work/postgres.env" "$POSTGRES_ENV"
sudo install -o root -g aiagent -m 0640 "$ROOT/deploy/operations.env.example" "$OPERATIONS_ENV"
sudo install -o root -g aiagent -m 0640 "$ROOT/deploy/compose.example.yaml" "$CONFIG_ROOT/compose.yaml"
sudo install -o root -g aiagent -m 0640 "$work/codex.toml" "$CONFIG_ROOT/codex.toml"
sudo install -o root -g aiagent -m 0640 "$ROOT/deploy/scholaraio-config.example.yaml" "$CONFIG_ROOT/scholaraio.yaml"
sudo install -o root -g aiagent -m 0750 \
  "$ROOT/scripts/gateway-stack.sh" "$ROOT/scripts/stack.sh" "$ROOT/scripts/compose-pg-dump.sh" \
  "$ROOT/scripts/compose-psql.sh" "$ROOT/scripts/compose-pg-restore.sh" \
  "$ROOT/scripts/backup.sh" "$ROOT/scripts/restore.sh" \
  "$ROOT/scripts/backup-stage3.sh" "$ROOT/scripts/restore-stage3.sh" \
  "$LIBEXEC/"
sudo install -o root -g root -m 0644 \
  "$ROOT/deploy/systemd/agent-gateway-compose.service" \
  /etc/systemd/system/agent-gateway-compose.service
sudo systemctl daemon-reload

(
  cd /tmp
  sudo -u aiagent env \
    HOME=/home/aiagent XDG_RUNTIME_DIR=/run/user/1036 \
    DOCKER_HOST=unix:///run/user/1036/podman/podman.sock \
    STACK_ENV="$STACK_ENV" COMPOSE_FILE="$CONFIG_ROOT/compose.yaml" \
    EXPECTED_COMPOSE_PROJECT=codex-cc-connect \
    EXPECTED_FEISHU_CONNECTION_ENABLED=true \
    GATEWAY_HEALTH_URL=http://127.0.0.1:18080 \
    "$LIBEXEC/gateway-stack.sh" --check config
)
for file in "$STACK_ENV" "$GATEWAY_ENV" "$POSTGRES_ENV" "$OPERATIONS_ENV"; do
  printf '%s %s %s\n' "$(sudo bash -c 'source "$1"; platform_file_owner_group "$2"' bash "$ROOT/scripts/lib/platform.sh" "$file")" \
    "$(sudo bash -c 'source "$1"; platform_file_mode "$2"' bash "$ROOT/scripts/lib/platform.sh" "$file")" "$file"
done
printf 'PASS stage5_production_prepared backup=%s image=%s\n' "$backup_dir" "$IMAGE"
