#!/usr/bin/env bash
set -Eeuo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
PROJECT=${DEV_COMPOSE_PROJECT:-codex-cc-connect-dev}
DEV_ROOT=${DEV_ROOT:-${TMPDIR:-/tmp}/codex-cc-connect-dev}
COMPOSE_BIN=${COMPOSE_BIN:-docker}
COMPOSE_FILE=${COMPOSE_FILE:-$ROOT/deploy/compose.example.yaml}
COMPOSE_OVERRIDE=${DEV_COMPOSE_OVERRIDE:-$ROOT/deploy/compose.dev.yaml}
GATEWAY_PORT=${DEV_GATEWAY_PORT:-18082}
IMAGE=${DEV_GATEWAY_IMAGE:-localhost/agent-gateway:dev}

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

[[ $PROJECT == codex-cc-connect-dev ]] || fail DEV_COMPOSE_PROJECT_MISMATCH
[[ $(basename "$DEV_ROOT") == codex-cc-connect-dev ]] || fail DEV_ROOT_NOT_DISPOSABLE
[[ -r $COMPOSE_FILE ]] || fail COMPOSE_FILE_UNAVAILABLE
[[ -r $COMPOSE_OVERRIDE ]] || fail DEV_COMPOSE_OVERRIDE_UNAVAILABLE
command -v "$COMPOSE_BIN" >/dev/null || fail COMPOSE_BIN_UNAVAILABLE

compose_env=$DEV_ROOT/compose.env
gateway_env=$DEV_ROOT/gateway.env
provider_env=$DEV_ROOT/provider.env
postgres_env=$DEV_ROOT/postgres.env
codex_root=$DEV_ROOT/codex
scholaraio_root=$DEV_ROOT/scholaraio
codex_home=$DEV_ROOT/codex-home

compose() {
  "$COMPOSE_BIN" compose --env-file "$compose_env" -f "$COMPOSE_FILE" -f "$COMPOSE_OVERRIDE" "$@"
}

write_runtime_files() {
  mkdir -p "$DEV_ROOT" "$codex_root/bin" "$scholaraio_root/data/libraries/papers" \
    "$scholaraio_root/projects" "$codex_home"
  cp "$ROOT/scripts/dev/fake-codex.mjs" "$codex_root/bin/codex"
  chmod 0755 "$codex_root/bin/codex"
  printf 'model = "dev-fake"\n' >"$codex_home/config.toml"
  printf 'ZJUTVIS_API_KEY=%s\n' "${DEV_PROVIDER_KEY:-dev-only-placeholder}" >"$provider_env"
  chmod 0640 "$provider_env"
  printf 'POSTGRES_DB=agent_gateway_dev\nPOSTGRES_USER=aiagent\nPOSTGRES_PASSWORD=%s\n' \
    "${DEV_DATABASE_PASSWORD:-dev-only-placeholder}" >"$postgres_env"
  printf '%s\n' \
    'FEISHU_CONNECTION_ENABLED=false' \
    'TEST_INGRESS_ENABLED=true' \
    'TEST_COMPONENTS_MODULE=/app/tests/integration/testComponents.mjs' \
    'DATABASE_HOST=postgres' 'DATABASE_PORT=5432' \
    'DATABASE_NAME=agent_gateway_dev' 'DATABASE_USER=aiagent' \
    "DATABASE_PASSWORD=${DEV_DATABASE_PASSWORD:-dev-only-placeholder}" \
    'DATABASE_POOL_MAX=5' 'DATABASE_CONNECTION_TIMEOUT_MS=3000' \
    'CODEX_BIN=/opt/codex/bin/codex' 'CODEX_HOME=/data/codex-home' \
    'SCHOLARAIO_ROOT=/srv/scholaraio' \
    'SCHOLARAIO_CONFIG=/etc/agent-gateway/scholaraio.yaml' \
    'CODEX_PROVIDER_BRIDGE_ENABLED=false' 'JOB_TIMEOUT_SECONDS=60' \
    'MAX_MESSAGE_CHARACTERS=4000' >"$gateway_env"
  printf '%s\n' \
    "COMPOSE_PROJECT_NAME=$PROJECT" "GATEWAY_ENV_FILE=$gateway_env" \
    "PROVIDER_ENV_FILE=$provider_env" "POSTGRES_ENV_FILE=$postgres_env" \
    "GATEWAY_IMAGE=$IMAGE" 'POSTGRES_IMAGE=docker.io/library/postgres:17' \
    "POSTGRES_DATA_ROOT=$DEV_ROOT/postgres" "SCHOLARAIO_ROOT=$scholaraio_root" \
    "CODEX_NPM_ROOT=$codex_root" "CODEX_HOME_ROOT=$codex_home" \
    "SCHOLARAIO_CONFIG_FILE=$DEV_ROOT/scholaraio.yaml" \
    "CODEX_CONFIG_FILE=$codex_home/config.toml" \
    'MAX_CONCURRENT_CODEX_PROCESSES=2' 'MAX_QUEUED_JOBS=20' \
    "GATEWAY_HEALTH_PORT=$GATEWAY_PORT" 'GATEWAY_MEMORY_LIMIT=2g' \
    'GATEWAY_PIDS_LIMIT=512' >"$compose_env"
  printf 'paths:\n  workspace_dir: /srv/scholaraio/projects\n' >"$DEV_ROOT/scholaraio.yaml"
}

check_runtime() {
  [[ -r $compose_env ]] || fail DEV_ENV_NOT_INITIALIZED
  [[ $(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$compose_env" | tail -n 1) == "$PROJECT" ]] || fail DEV_PROJECT_ENV_MISMATCH
  [[ $(sed -n 's/^FEISHU_CONNECTION_ENABLED=//p' "$gateway_env" | tail -n 1) == false ]] || fail DEV_FEISHU_ENABLED
  [[ $(sed -n 's/^TEST_INGRESS_ENABLED=//p' "$gateway_env" | tail -n 1) == true ]] || fail DEV_TEST_INGRESS_DISABLED
  compose config -q
}

build() {
  "$COMPOSE_BIN" build --file "$ROOT/containers/gateway-test.Containerfile" --tag "$IMAGE" "$ROOT"
}

wait_ready() {
  for _ in $(seq 1 30); do
    if curl --fail --silent "http://127.0.0.1:$GATEWAY_PORT/health/ready" >/dev/null; then
      return 0
    fi
    sleep 2
  done
  fail DEV_GATEWAY_READY_TIMEOUT
}

action=${1:-}
case $action in
  --check)
    write_runtime_files
    check_runtime
    printf 'PASS dev_check project=%s root=%s\n' "$PROJECT" "$DEV_ROOT"
    ;;
  --plan)
    printf 'project=%s\nroot=%s\nimpact=disposable local Compose only\n' "$PROJECT" "$DEV_ROOT"
    printf 'up=build fake Codex image and start postgres/gateway\nsmoke=health plus /new and fake Codex turn\ndown=compose down --remove-orphans\nclean=remove only exact DEV_ROOT after down\n'
    ;;
  up)
    write_runtime_files
    check_runtime
    build
    compose up -d
    wait_ready
    printf 'PASS dev_up project=%s port=%s\n' "$PROJECT" "$GATEWAY_PORT"
    ;;
smoke)
    check_runtime
    curl --fail --silent "http://127.0.0.1:$GATEWAY_PORT/health/ready" >/dev/null
    event_key="dev-new-$(date +%s%N)"
    response=$(curl --fail --silent --show-error -X POST \
      -H 'content-type: application/json' \
      -d "{\"userKey\":\"dev-user\",\"eventKey\":\"$event_key\",\"text\":\"/new\"}" \
      "http://127.0.0.1:$GATEWAY_PORT/test/inbound")
    printf '%s\n' "$response" | grep -q 'conversation_created' || fail DEV_NEW_FAILED
    printf 'PASS dev_smoke project=%s\n' "$PROJECT"
    ;;
  down)
    check_runtime
    compose down --remove-orphans
    printf 'PASS dev_down project=%s\n' "$PROJECT"
    ;;
  clean)
    check_runtime
    compose down --remove-orphans
    [[ $(basename "$DEV_ROOT") == codex-cc-connect-dev ]] || fail DEV_ROOT_NOT_DISPOSABLE
    rm -rf -- "$DEV_ROOT"
    printf 'PASS dev_clean project=%s\n' "$PROJECT"
    ;;
  *)
    printf 'usage: %s --check|--plan|up|smoke|down|clean\n' "$0" >&2
    exit 2
    ;;
esac
