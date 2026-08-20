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
REPOSITORY_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
# shellcheck source=lib/platform.sh
source "$REPOSITORY_ROOT/scripts/lib/platform.sh"
REBUILD_SCRIPT=$REPOSITORY_ROOT/scripts/rebuild-stage2-test-stack.sh
PROVIDER_ENV_FILE=/etc/agent-gateway/provider.env
STACK_ENV=/etc/agent-gateway/stack-test.env
COMPOSE_FILE=/etc/agent-gateway/compose.yaml
COMPOSE_OVERRIDE=/lv_home/ai-agent/build/stage2-podman34.override.yaml
TEST_PROJECT_HOST=/lv_home/ai-agent/scholaraio/projects/provider-persistence-test-user/provider-persistence-test-project
TEST_PROJECT_CONTAINER=/srv/scholaraio/projects/provider-persistence-test-user/provider-persistence-test-project

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

[[ $(id -un) == "$EXPECTED_OPERATOR" ]] || fail PROVIDER_VALIDATION_OPERATOR_MISMATCH
[[ -f $REBUILD_SCRIPT && -x $REBUILD_SCRIPT ]] || fail PROVIDER_VALIDATION_REBUILD_SCRIPT_UNAVAILABLE
bash -n "$REBUILD_SCRIPT"

if [[ $mode == --check ]]; then
  printf 'PASS provider_persistence_validation_check operator=%s\n' "$EXPECTED_OPERATOR"
  exit 0
fi

cat <<PLAN
operator=$EXPECTED_OPERATOR
compose_project=codex-cc-connect-test
provider_env=$PROVIDER_ENV_FILE
gateway_health=http://127.0.0.1:18080
test_project=$TEST_PROJECT_HOST
production_consumer_action=none
feishu_connection_expected=false
PLAN

if [[ $mode == --plan ]]; then
  exit 0
fi

sudo -v
sudo test -f "$PROVIDER_ENV_FILE" || fail PROVIDER_ENV_FILE_UNAVAILABLE
sudo test "$(sudo bash -c 'source "$1"; platform_file_owner_group "$2"' bash "$REPOSITORY_ROOT/scripts/lib/platform.sh" "$PROVIDER_ENV_FILE")" = root:aiagent || fail PROVIDER_ENV_OWNER_INVALID
sudo test "$(sudo bash -c 'source "$1"; platform_file_mode "$2"' bash "$REPOSITORY_ROOT/scripts/lib/platform.sh" "$PROVIDER_ENV_FILE")" = 640 || fail PROVIDER_ENV_MODE_INVALID
sudo grep -qx 'PROVIDER_ENV_FILE=/etc/agent-gateway/provider.env' "$STACK_ENV" || fail PROVIDER_STACK_REFERENCE_INVALID

bash "$REBUILD_SCRIPT" --run

temporary_script=$(mktemp /tmp/provider-persistence-validation.XXXXXX)
chmod 0644 "$temporary_script"
trap 'rm -f "$temporary_script"' EXIT
cat >"$temporary_script" <<'AIAGENT'
set -Eeuo pipefail

export HOME=/home/aiagent
export XDG_RUNTIME_DIR=/run/user/$(id -u)
export DOCKER_HOST=unix://$XDG_RUNTIME_DIR/podman/podman.sock

STACK_ENV=/etc/agent-gateway/stack-test.env
COMPOSE_FILE=/etc/agent-gateway/compose.yaml
COMPOSE_OVERRIDE=/lv_home/ai-agent/build/stage2-podman34.override.yaml
TEST_PROJECT_HOST=/lv_home/ai-agent/scholaraio/projects/provider-persistence-test-user/provider-persistence-test-project
TEST_PROJECT_CONTAINER=/srv/scholaraio/projects/provider-persistence-test-user/provider-persistence-test-project
compose=(/usr/bin/docker compose --env-file "$STACK_ENV" -f "$COMPOSE_FILE" -f "$COMPOSE_OVERRIDE")

if [[ -e $TEST_PROJECT_HOST ]]; then
  unexpected_path=$(find "$TEST_PROJECT_HOST" -mindepth 1 \
    ! -path "$TEST_PROJECT_HOST/refs" \
    ! -path "$TEST_PROJECT_HOST/refs/papers.json" \
    ! -path "$TEST_PROJECT_HOST/provider-persistence-ok.txt" \
    -print -quit)
  [[ -z $unexpected_path ]] || {
    printf '%s\n' PROVIDER_TEST_PROJECT_UNEXPECTED_CONTENT >&2
    exit 1
  }
  rm -f -- "$TEST_PROJECT_HOST/provider-persistence-ok.txt"
else
  install -d -m 0750 "$TEST_PROJECT_HOST/refs"
fi
printf '%s\n' '[]' >"$TEST_PROJECT_HOST/refs/papers.json"

gateway_id=$("${compose[@]}" ps -q agent-gateway)
test -n "$gateway_id" || {
  printf '%s\n' PROVIDER_TEST_GATEWAY_MISSING >&2
  exit 1
}
test "$(podman inspect -f '{{.State.Status}}' "$gateway_id")" = running
podman exec "$gateway_id" sh -lc 'test -n "${ZJUTVIS_API_KEY:-}"'
curl --fail --silent --show-error http://127.0.0.1:18080/health/ready >/dev/null

set +e
podman exec --workdir "$TEST_PROJECT_CONTAINER" "$gateway_id" sh -lc '
  CODEX_HOME=/data/codex-home timeout 180 /opt/codex/bin/codex \
    --disable enable_request_compression \
    -c '\''model_providers.zjutvis.base_url="http://127.0.0.1:18081/v1"'\'' \
    exec \
    --skip-git-repo-check \
    --sandbox workspace-write \
    --color never \
    "Create exactly one file named provider-persistence-ok.txt in the current directory. Its complete content must be: provider-persistence-ok" \
    >/tmp/provider-persistence-codex.log 2>&1
'
codex_status=$?
set -e
if (( codex_status != 0 )); then
  category=$(podman exec "$gateway_id" sh -lc '
    log=/tmp/provider-persistence-codex.log
    if grep -Eqi "401|unauthorized|authentication|api.?key" "$log"; then
      echo authentication
    elif grep -Eqi "environment variable.*(not set|missing)|missing.*api.?key|ZJUTVIS_API_KEY.*(not set|missing)" "$log"; then
      echo provider-env-missing
    elif grep -Eqi "429|rate.?limit|quota" "$log"; then
      echo rate-limit
    elif grep -Eqi "timed out|timeout" "$log"; then
      echo timeout
    elif grep -Eqi "dns|resolve|connection|certificate|network|502" "$log"; then
      echo network
    else
      echo codex-turn
    fi
  ')
  printf 'PROVIDER_PERSISTENCE_CODEX_SMOKE_FAILED category=%s\n' "$category" >&2
  printf 'preserved_test_project=%s\n' "$TEST_PROJECT_HOST" >&2
  exit 1
fi

test "$(cat "$TEST_PROJECT_HOST/provider-persistence-ok.txt")" = provider-persistence-ok
rm -rf -- "$TEST_PROJECT_HOST"
rmdir /lv_home/ai-agent/scholaraio/projects/provider-persistence-test-user 2>/dev/null || true
printf '%s\n' 'PASS provider_persistence_gateway_smoke'
AIAGENT

(
  cd /tmp
  sudo -n -u aiagent /bin/bash "$temporary_script"
)

printf '%s\n' 'PASS provider_persistence_validation'
