#!/usr/bin/env bash
set -Eeuo pipefail

mode=${1:-}
action=${2:-}
if [[ $mode != --check && $mode != --plan && $mode != --run ]]; then
  printf 'usage: %s --check|--plan|--run config|up|down|restart|status|health\n' "$0" >&2
  exit 2
fi
case $action in
  config|up|down|restart|status|health) ;;
  *) printf 'usage: %s --check|--plan|--run config|up|down|restart|status|health\n' "$0" >&2; exit 2 ;;
esac

: "${STACK_ENV:?STACK_ENV is required}"
: "${COMPOSE_FILE:?COMPOSE_FILE is required}"
: "${EXPECTED_COMPOSE_PROJECT:?EXPECTED_COMPOSE_PROJECT is required}"
: "${GATEWAY_HEALTH_URL:?GATEWAY_HEALTH_URL is required}"
COMPOSE_BIN=${COMPOSE_BIN:-/usr/bin/docker}
CURL_BIN=${CURL_BIN:-curl}
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}
export DOCKER_HOST=${DOCKER_HOST:-unix://$XDG_RUNTIME_DIR/podman/podman.sock}

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

stack_value() {
  local key=$1
  sed -n "s/^${key}=//p" "$STACK_ENV" | tail -n 1
}

[[ -r $STACK_ENV ]] || fail STACK_ENV_UNAVAILABLE
[[ -r $COMPOSE_FILE ]] || fail COMPOSE_FILE_UNAVAILABLE
[[ $(stack_value COMPOSE_PROJECT_NAME) == "$EXPECTED_COMPOSE_PROJECT" ]] || fail COMPOSE_PROJECT_MISMATCH
[[ $GATEWAY_HEALTH_URL =~ ^http://127\.0\.0\.1:[0-9]+$ ]] || fail GATEWAY_HEALTH_URL_NOT_LOOPBACK
command -v "$COMPOSE_BIN" >/dev/null || fail COMPOSE_BIN_UNAVAILABLE
command -v "$CURL_BIN" >/dev/null || fail CURL_BIN_UNAVAILABLE

gateway_env=$(stack_value GATEWAY_ENV_FILE)
[[ -n $gateway_env && -r $gateway_env ]] || fail GATEWAY_ENV_UNAVAILABLE
if [[ -n ${EXPECTED_FEISHU_CONNECTION_ENABLED:-} ]]; then
  actual_feishu=$(sed -n 's/^FEISHU_CONNECTION_ENABLED=//p' "$gateway_env" | tail -n 1)
  [[ $actual_feishu == "$EXPECTED_FEISHU_CONNECTION_ENABLED" ]] || fail FEISHU_CONNECTION_MODE_MISMATCH
fi

compose=("$COMPOSE_BIN" compose --env-file "$STACK_ENV" -f "$COMPOSE_FILE")
if [[ -n ${COMPOSE_OVERRIDE:-} ]]; then
  [[ -r $COMPOSE_OVERRIDE ]] || fail COMPOSE_OVERRIDE_UNAVAILABLE
  compose+=(-f "$COMPOSE_OVERRIDE")
fi
"${compose[@]}" config -q

if [[ $mode == --check ]]; then
  printf 'PASS stack_check action=%s project=%s\n' "$action" "$EXPECTED_COMPOSE_PROJECT"
  exit 0
fi

case $action in
  config) command=("${compose[@]}" config) ;;
  up) command=("${compose[@]}" up -d) ;;
  down) command=("${compose[@]}" down --remove-orphans) ;;
  restart) command=("${compose[@]}" restart) ;;
  status) command=("${compose[@]}" ps) ;;
  health) command=("$CURL_BIN" --fail --silent --show-error "$GATEWAY_HEALTH_URL/health/ready") ;;
esac

if [[ $mode == --plan ]]; then
  printf 'project=%s\naction=%s\ncommand=' "$EXPECTED_COMPOSE_PROJECT" "$action"
  printf '%q ' "${command[@]}"
  printf '\n'
  exit 0
fi

"${command[@]}"
if [[ $action == up || $action == restart ]]; then
  for attempt in {1..30}; do
    if "$CURL_BIN" --fail --silent --show-error "$GATEWAY_HEALTH_URL/health/ready" >/dev/null; then
      printf 'PASS stack_%s project=%s\n' "$action" "$EXPECTED_COMPOSE_PROJECT"
      exit 0
    fi
    sleep 2
  done
  fail GATEWAY_READY_TIMEOUT
fi
if [[ $action == health ]]; then printf '\n'; fi
