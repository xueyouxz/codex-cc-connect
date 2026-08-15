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

script_file=$(mktemp /tmp/reset-stage2-test-database.XXXXXX)
trap 'rm -f "$script_file"' EXIT
chmod 0644 "$script_file"
cat >"$script_file" <<'AIAGENT'
#!/usr/bin/env bash
set -Eeuo pipefail
export HOME=/home/aiagent
export XDG_RUNTIME_DIR=/run/user/1036
export DOCKER_HOST=unix:///run/user/1036/podman/podman.sock
STACK_ENV=/etc/agent-gateway/stack-test.env
COMPOSE_FILE=/etc/agent-gateway/compose.yaml
OVERRIDE=/lv_home/ai-agent/build/stage2-podman34.override.yaml
compose() {
  /usr/bin/docker compose --env-file "$STACK_ENV" -f "$COMPOSE_FILE" -f "$OVERRIDE" "$@"
}
grep -Eq '^COMPOSE_PROJECT_NAME=codex-cc-connect-test$' "$STACK_ENV"
grep -Eq '^POSTGRES_DATA_ROOT=/lv_home/ai-agent/postgres-test$' "$STACK_ENV"
GATEWAY_ENV_FILE=$(sed -n 's/^GATEWAY_ENV_FILE=//p' "$STACK_ENV" | head -n 1)
grep -Eq '^FEISHU_CONNECTION_ENABLED=false$' "$GATEWAY_ENV_FILE"
compose stop agent-gateway >/dev/null
compose exec -T postgres sh -lc '
  psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" <<"SQL"
TRUNCATE TABLE inbound_events, outbox, job_history, jobs, conversations, projects, users
RESTART IDENTITY CASCADE;
SQL
'
printf '%s\n' 'PASS stage2_test_database_reset'
AIAGENT
(
  cd /tmp
  sudo -n -u aiagent /bin/bash -c 'exec /bin/bash "$1"' bash "$script_file"
)
