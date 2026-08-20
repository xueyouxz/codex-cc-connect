#!/usr/bin/env bash
set -Eeuo pipefail

STACK_ENV=/etc/agent-gateway/stack-test.env
COMPOSE_FILE=/etc/agent-gateway/compose.yaml
OVERRIDE=/lv_home/ai-agent/build/stage2-podman34.override.yaml
GATEWAY_ENV=/etc/agent-gateway/gateway-test.env
BACKUP=/lv_home/ai-agent/backups/stage2-before-19cab36/postgres-stage2.dump
IMAGE=localhost/agent-gateway:stage2-current
MAX_OUTPUT_BYTES=${MAX_OUTPUT_BYTES:-12000}

usage() {
  printf 'usage: %s --run\n' "$0" >&2
}

if [[ ${1:-} != --run ]]; then
  usage
  exit 2
fi

if [[ $(id -un) != zhangxueyou ]]; then
  printf '%s\n' '必须以 zhangxueyou 执行此脚本。' >&2
  exit 2
fi

print_command() {
  printf '+ '
  printf '%q ' "$@"
  printf '\n'
}

emit_limited() {
  local output_file=$1
  local output_bytes
  output_bytes=$(wc -c <"$output_file")
  if (( output_bytes <= MAX_OUTPUT_BYTES )); then
    cat "$output_file"
    return
  fi

  local half=$((MAX_OUTPUT_BYTES / 2))
  head -c "$half" "$output_file"
  printf '\n[output truncated: %s bytes total; showing first and last %s bytes]\n' \
    "$output_bytes" "$half"
  tail -c "$half" "$output_file"
}

run_limited() {
  local output_file status
  output_file=$(mktemp)
  print_command "$@"
  if "$@" >"$output_file" 2>&1; then
    status=0
  else
    status=$?
  fi
  emit_limited "$output_file"
  rm -f "$output_file"
  return "$status"
}

run_as_aiagent() {
  local script_file status
  script_file=$(mktemp /tmp/rebuild-stage2-test-stack.XXXXXX)
  chmod 0644 "$script_file"
  cat >"$script_file"

  print_command sudo -n -u aiagent /bin/bash -c \
    'cd /tmp && export HOME=/home/aiagent XDG_RUNTIME_DIR=/run/user/1036 DOCKER_HOST=unix:///run/user/1036/podman/podman.sock && exec /bin/bash "$1"' \
    bash "$script_file"
  if (
    cd /tmp
    sudo -n -u aiagent /bin/bash -c \
      'export HOME=/home/aiagent XDG_RUNTIME_DIR=/run/user/1036 DOCKER_HOST=unix:///run/user/1036/podman/podman.sock && exec /bin/bash "$1"' \
      bash "$script_file"
  ); then
    status=0
  else
    status=$?
  fi
  rm -f "$script_file"
  return "$status"
}

run_limited sudo -n chown aiagent:aiagent \
  /lv_home/ai-agent/backups/stage2-before-19cab36
run_limited sudo -n chmod 0750 \
  /lv_home/ai-agent/backups/stage2-before-19cab36

gateway_env_temp=$(mktemp)
trap 'rm -f "$gateway_env_temp"' EXIT
sudo -n awk '
BEGIN { replaced = 0 }
/^DATABASE_HOST=/ {
  print "DATABASE_HOST=postgres"
  replaced = 1
  next
}
/^TEST_COMPONENTS_MODULE=/ {
  print "TEST_COMPONENTS_MODULE=/app/tests/integration/testComponents.mjs"
  replaced_components = 1
  next
}
{ print }
END {
  if (!replaced) print "DATABASE_HOST=postgres"
  if (!replaced_components) print "TEST_COMPONENTS_MODULE=/app/tests/integration/testComponents.mjs"
}
' "$GATEWAY_ENV" >"$gateway_env_temp"
sudo -n install --owner=root --group=aiagent --mode=0640 \
  "$gateway_env_temp" "$GATEWAY_ENV"

run_as_aiagent <<'AIAGENT'
set -Eeuo pipefail
trap 'status=$?; printf "stage2 rebuild stopped at line %s with exit %s\n" "${BASH_LINENO[0]:-unknown}" "$status" >&2; exit "$status"' ERR

STACK_ENV=/etc/agent-gateway/stack-test.env
COMPOSE_FILE=/etc/agent-gateway/compose.yaml
OVERRIDE=/lv_home/ai-agent/build/stage2-podman34.override.yaml
BACKUP=/lv_home/ai-agent/backups/stage2-before-19cab36/postgres-stage2.dump
IMAGE=localhost/agent-gateway:stage2-current
MAX_OUTPUT_BYTES=${MAX_OUTPUT_BYTES:-12000}

print_command() {
  printf '+ '
  printf '%q ' "$@"
  printf '\n'
}

emit_limited() {
  local output_file=$1
  local output_bytes
  output_bytes=$(wc -c <"$output_file")
  if (( output_bytes <= MAX_OUTPUT_BYTES )); then
    cat "$output_file"
    return
  fi

  local half=$((MAX_OUTPUT_BYTES / 2))
  head -c "$half" "$output_file"
  printf '\n[output truncated: %s bytes total; showing first and last %s bytes]\n' \
    "$output_bytes" "$half"
  tail -c "$half" "$output_file"
}

run_limited() {
  local output_file status
  output_file=$(mktemp)
  print_command "$@"
  if "$@" >"$output_file" 2>&1; then
    status=0
  else
    status=$?
  fi
  emit_limited "$output_file"
  rm -f "$output_file"
  return "$status"
}

compose() {
  /usr/bin/docker compose \
    --env-file "$STACK_ENV" \
    -f "$COMPOSE_FILE" \
    -f "$OVERRIDE" \
    "$@"
}

compose_id() {
  compose ps -q "$1"
}

container_state() {
  podman inspect -f '{{.State.Status}}' "$1"
}

wait_healthy() {
  (
    local container_id=$1
    local service_name=$2
    local attempt

    for attempt in $(seq 1 30); do
      if [[ $(container_state "$container_id") != running ]]; then
        printf 'container stopped before healthcheck: %s\n' "$service_name" >&2
        compose ps -a "$service_name"
        compose logs --no-color --tail 100 "$service_name"
        exit 1
      fi
      printf '+ podman healthcheck run %q (attempt %s/30)\n' \
        "$container_id" "$attempt"
      if podman healthcheck run "$container_id"; then
        exit 0
      fi
      sleep 3
    done

    printf 'healthcheck timed out: %s\n' "$service_name" >&2
    compose logs --no-color --tail 100 "$service_name"
    exit 1
  )
}

printf '{}\n' >"$OVERRIDE"

test "$(id -un)" = aiagent
test -r "$STACK_ENV"
test -r "$COMPOSE_FILE"
grep -Eq '^COMPOSE_PROJECT_NAME=codex-cc-connect-test$' "$STACK_ENV"
grep -Eq '^POSTGRES_DATA_ROOT=/lv_home/ai-agent/postgres-test$' "$STACK_ENV"
grep -Eq '^GATEWAY_HEALTH_PORT=18080$' "$STACK_ENV"
podman image exists "$IMAGE"
podman image exists docker.io/library/postgres:17
test "$(podman info --format '{{.Host.NetworkBackend}}')" = netavark

GATEWAY_ENV_FILE=$(sed -n 's/^GATEWAY_ENV_FILE=//p' "$STACK_ENV" | head -n 1)
test -n "$GATEWAY_ENV_FILE"
test -r "$GATEWAY_ENV_FILE"
grep -Eq '^DATABASE_PASSWORD=.+$' "$GATEWAY_ENV_FILE"
! grep -Eq '^DATABASE_PASSWORD=(replace-me)?$' "$GATEWAY_ENV_FILE"
grep -Eq '^DATABASE_HOST=postgres$' "$GATEWAY_ENV_FILE"
grep -Eq '^TEST_INGRESS_ENABLED=true$' "$GATEWAY_ENV_FILE"
grep -Eq '^FEISHU_CONNECTION_ENABLED=false$' "$GATEWAY_ENV_FILE"
grep -Eq '^CODEX_PROVIDER_BRIDGE_ENABLED=true$' "$GATEWAY_ENV_FILE"
grep -Eq '^CODEX_PROVIDER_ID=zjutvis$' "$GATEWAY_ENV_FILE"
grep -Eq '^CODEX_PROVIDER_UPSTREAM_URL=https://api\.zjutvis\.cn/v1$' "$GATEWAY_ENV_FILE"
grep -Eq '^CODEX_PROVIDER_BRIDGE_PORT=18081$' "$GATEWAY_ENV_FILE"

run_limited compose config -q

umask 077
if [[ ! -s $BACKUP ]]; then
  print_command compose exec -T postgres sh -lc 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom'
  compose exec -T postgres \
    sh -lc 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' \
    >"$BACKUP"
fi
test -s "$BACKUP"

POSTGRES_ID=$(compose_id postgres)
printf 'postgres_container_id=%s\n' "$POSTGRES_ID"
if [[ -z $POSTGRES_ID ]]; then
  run_limited compose up -d postgres
  POSTGRES_ID=$(compose_id postgres)
elif [[ $(container_state "$POSTGRES_ID") != running ]]; then
  run_limited compose start postgres
fi
if [[ -z $POSTGRES_ID ]]; then
  run_limited compose ps -a
  exit 1
fi
printf 'postgres_state=%s\n' "$(container_state "$POSTGRES_ID")"
wait_healthy "$POSTGRES_ID" postgres

run_limited compose up -d --no-deps --force-recreate agent-gateway
GATEWAY_ID=$(compose_id agent-gateway)
printf 'gateway_container_id=%s\n' "$GATEWAY_ID"
if [[ -z $GATEWAY_ID ]]; then
  run_limited compose ps -a
  run_limited compose logs --no-color --tail 100 agent-gateway || true
  exit 1
fi
printf 'gateway_state=%s\n' "$(container_state "$GATEWAY_ID")"
wait_healthy "$GATEWAY_ID" agent-gateway

GATEWAY_PID=$(podman inspect -f '{{.State.Pid}}' "$GATEWAY_ID")
ROUTE_OUTPUT=$(podman unshare nsenter -t "$GATEWAY_PID" -n -- /usr/sbin/ip route show default)
printf '%s\n' "$ROUTE_OUTPUT"
if [[ $(grep -c '^default ' <<<"$ROUTE_OUTPUT") -ne 1 ]]; then
  printf '%s\n' 'unexpected default route count; stopping before Provider traffic' >&2
  exit 1
fi
test "$(podman network inspect -f '{{.Internal}}' codex-cc-connect-test_control)" = true
test "$(podman network inspect -f '{{.Internal}}' codex-cc-connect-test_egress)" = false
podman network inspect codex-cc-connect-test_control | \
  grep -Eq '"dns_enabled"[[:space:]]*:[[:space:]]*true|"DNSEnabled"[[:space:]]*:[[:space:]]*true'

run_limited curl --fail --silent --show-error \
  http://127.0.0.1:18080/health/live
run_limited curl --fail --silent --show-error \
  http://127.0.0.1:18080/health/ready
VERSION_OUTPUT=$(curl --fail --silent --show-error \
  http://127.0.0.1:18080/version)
if ! grep -Eq '"databaseRevision":"005"' <<<"$VERSION_OUTPUT"; then
  printf '%s\n' 'unexpected database revision' >&2
  exit 1
fi
printf '%s\n' 'database_revision=005'

run_limited compose ps
AIAGENT
