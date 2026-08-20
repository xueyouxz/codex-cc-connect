#!/usr/bin/env bash
set -Eeuo pipefail

mode=${1:-}
case $mode in
  --check|--plan|--run) ;;
  *)
    printf 'usage: %s --check|--plan|--run\n' "$0" >&2
    exit 2
    ;;
esac

EXPECTED_OPERATOR=${EXPECTED_OPERATOR:-zhangxueyou}
PROVIDER_ENV_FILE=/etc/agent-gateway/provider.env
STACK_ENV_FILE=/etc/agent-gateway/stack-test.env
INSTALL_ROOT=/usr/local/libexec/agent-gateway
WRAPPER_TARGET=$INSTALL_ROOT/codex-with-provider.sh
AIAGENT_BIN_DIR=/home/aiagent/.local/bin
AIAGENT_CODEX_LINK=$AIAGENT_BIN_DIR/codex
CODEX_REAL_BIN=/lv_home/ai-agent/codex-npm/bin/codex
REPOSITORY_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
# shellcheck source=lib/platform.sh
source "$REPOSITORY_ROOT/scripts/lib/platform.sh"
WRAPPER_SOURCE=$REPOSITORY_ROOT/scripts/codex-with-provider.sh

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

[[ $(id -un) == "$EXPECTED_OPERATOR" ]] || fail PROVIDER_INSTALL_OPERATOR_MISMATCH
[[ -f $WRAPPER_SOURCE && -x $WRAPPER_SOURCE ]] || fail PROVIDER_WRAPPER_SOURCE_UNAVAILABLE
bash -n "$WRAPPER_SOURCE"

if [[ $mode == --check ]]; then
  printf 'PASS provider_persistence_check operator=%s\n' "$EXPECTED_OPERATOR"
  exit 0
fi

cat <<PLAN
operator=$EXPECTED_OPERATOR
provider_env=$PROVIDER_ENV_FILE
stack_env=$STACK_ENV_FILE
wrapper_target=$WRAPPER_TARGET
aiagent_codex=$AIAGENT_CODEX_LINK
real_codex=$CODEX_REAL_BIN
production_consumer_action=none
gateway_restart_action=none
PLAN

if [[ $mode == --plan ]]; then
  exit 0
fi

sudo -v
sudo test -x "$CODEX_REAL_BIN" || fail CODEX_REAL_BIN_UNAVAILABLE
sudo test -f "$STACK_ENV_FILE" || fail STACK_TEST_ENV_UNAVAILABLE

timestamp=$(date +%Y%m%dT%H%M%S)
provider_backup=
stack_backup=$STACK_ENV_FILE.before-provider-persistence-$timestamp

if sudo test -f "$PROVIDER_ENV_FILE"; then
  provider_backup=$PROVIDER_ENV_FILE.before-provider-persistence-$timestamp
  sudo cp -a "$PROVIDER_ENV_FILE" "$provider_backup"
fi
sudo cp -a "$STACK_ENV_FILE" "$stack_backup"

sudo install -d -o root -g aiagent -m 0750 /etc/agent-gateway "$INSTALL_ROOT"
sudo install -o root -g aiagent -m 0750 "$WRAPPER_SOURCE" "$WRAPPER_TARGET"
sudo install -d -o aiagent -g aiagent -m 0750 "$AIAGENT_BIN_DIR"
sudo ln -sfn "$WRAPPER_TARGET" "$AIAGENT_CODEX_LINK"
sudo chown -h aiagent:aiagent "$AIAGENT_CODEX_LINK"

provider_key=
trap 'unset provider_key' EXIT
read -rsp '请输入已轮换的 ZJUTVIS_API_KEY: ' provider_key
printf '\n'
[[ -n $provider_key ]] || fail PROVIDER_CREDENTIAL_EMPTY

sudo install -o root -g aiagent -m 0640 /dev/null "$PROVIDER_ENV_FILE"
printf 'ZJUTVIS_API_KEY=%s\n' "$provider_key" | sudo tee "$PROVIDER_ENV_FILE" >/dev/null
unset provider_key
sudo chown root:aiagent "$PROVIDER_ENV_FILE"
sudo chmod 0640 "$PROVIDER_ENV_FILE"

if sudo grep -q '^PROVIDER_ENV_FILE=' "$STACK_ENV_FILE"; then
  sudo sed -i 's|^PROVIDER_ENV_FILE=.*$|PROVIDER_ENV_FILE=/etc/agent-gateway/provider.env|' "$STACK_ENV_FILE"
else
  printf '%s\n' 'PROVIDER_ENV_FILE=/etc/agent-gateway/provider.env' | sudo tee -a "$STACK_ENV_FILE" >/dev/null
fi

printf 'provider_metadata=%s %s %s\n' \
  "$(sudo bash -c 'source "$1"; platform_file_owner_group "$2"' bash "$REPOSITORY_ROOT/scripts/lib/platform.sh" "$PROVIDER_ENV_FILE")" \
  "$(sudo bash -c 'source "$1"; platform_file_mode "$2"' bash "$REPOSITORY_ROOT/scripts/lib/platform.sh" "$PROVIDER_ENV_FILE")" \
  "$PROVIDER_ENV_FILE"
(
  cd /tmp
  sudo -u aiagent env -u ZJUTVIS_API_KEY HOME=/home/aiagent "$AIAGENT_CODEX_LINK" --version
  sudo -u aiagent env HOME=/home/aiagent /bin/bash -lc 'command -v codex'
)

printf 'backup_timestamp=%s\n' "$timestamp"
printf 'stack_backup=%s\n' "$stack_backup"
if [[ -n $provider_backup ]]; then
  printf 'provider_backup=%s\n' "$provider_backup"
else
  printf '%s\n' 'provider_backup=none'
fi
printf '%s\n' 'PASS provider_persistence_install'
