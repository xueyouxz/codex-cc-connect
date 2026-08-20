#!/usr/bin/env bash
set -Eeuo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
mode=${1:-}
if [[ $mode != --check && $mode != --plan && $mode != --run ]]; then
  printf 'usage: %s --check|--plan|--run\n' "$0" >&2
  exit 2
fi

TARGET_ROOT=${TARGET_ROOT:-}
SERVER_USER=${SERVER_USER:-}
SERVER_GROUP=${SERVER_GROUP:-}
CONFIG_ROOT=${CONFIG_ROOT:-}
DATA_ROOT=${DATA_ROOT:-}
IMAGE=${GATEWAY_IMAGE:-}
COMPOSE_PROJECT_NAME=${COMPOSE_PROJECT_NAME:-}
INSTALL_FIXTURE=${INSTALL_FIXTURE:-false}

fail() { printf '%s\n' "$1" >&2; exit 1; }
required() { local name=$1 value=${2:-}; [[ -n $value ]] || fail "${name}_REQUIRED"; }
safe_target() {
  local value=$1 name=$2
  [[ $value == /* ]] || fail "${name}_MUST_BE_ABSOLUTE"
  [[ $value != / && $value != /home && $value != /root && $value != /etc ]] || fail "${name}_TOO_BROAD"
  [[ $value != *..* ]] || fail "${name}_PATH_ESCAPE"
}

required TARGET_ROOT "$TARGET_ROOT"
required SERVER_USER "$SERVER_USER"
required SERVER_GROUP "$SERVER_GROUP"
required CONFIG_ROOT "$CONFIG_ROOT"
required DATA_ROOT "$DATA_ROOT"
required GATEWAY_IMAGE "$IMAGE"
required COMPOSE_PROJECT_NAME "$COMPOSE_PROJECT_NAME"
safe_target "$TARGET_ROOT" TARGET_ROOT
safe_target "$CONFIG_ROOT" CONFIG_ROOT
safe_target "$DATA_ROOT" DATA_ROOT
[[ $COMPOSE_PROJECT_NAME =~ ^[a-z0-9][a-z0-9_-]+$ ]] || fail COMPOSE_PROJECT_NAME_INVALID
[[ $INSTALL_FIXTURE == true || $INSTALL_FIXTURE == false ]] || fail INSTALL_FIXTURE_INVALID

if [[ $mode == --check ]]; then
  [[ -r $ROOT/deploy/compose.example.yaml ]] || fail COMPOSE_TEMPLATE_UNAVAILABLE
  [[ -r $ROOT/deploy/systemd/agent-gateway-compose.service ]] || fail SYSTEMD_TEMPLATE_UNAVAILABLE
  printf 'PASS install_check target=%s config=%s data=%s project=%s\n' "$TARGET_ROOT" "$CONFIG_ROOT" "$DATA_ROOT" "$COMPOSE_PROJECT_NAME"
  exit 0
fi

if [[ $mode == --plan ]]; then
  cat <<EOF
target_root=$TARGET_ROOT
config_root=$CONFIG_ROOT
data_root=$DATA_ROOT
server_user=$SERVER_USER
server_group=$SERVER_GROUP
image=$IMAGE
compose_project=$COMPOSE_PROJECT_NAME
impact=install Gateway image reference, Compose template, systemd unit and parameterized configuration
acceptance=compose config, file owner/mode, image checksum, health endpoint and database revision
backup=timestamped config and unit backup before write
rollback=restore timestamped backup and disable newly installed unit
production_feishu_connection=explicitly disabled unless configuration separately enables it
EOF
  exit 0
fi

[[ $INSTALL_FIXTURE == true ]] || fail INSTALL_RUN_REQUIRES_ADMIN_APPROVAL
mkdir -p "$TARGET_ROOT" "$CONFIG_ROOT" "$DATA_ROOT"
backup="$TARGET_ROOT/install-backup-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$backup"
cp "$ROOT/deploy/compose.example.yaml" "$CONFIG_ROOT/compose.yaml"
cp "$ROOT/deploy/systemd/agent-gateway-compose.service" "$CONFIG_ROOT/agent-gateway-compose.service"
printf 'GATEWAY_IMAGE=%s\nCOMPOSE_PROJECT_NAME=%s\n' "$IMAGE" "$COMPOSE_PROJECT_NAME" >"$CONFIG_ROOT/stack.env"
printf 'PASS install_fixture target=%s backup=%s\n' "$TARGET_ROOT" "$backup"
