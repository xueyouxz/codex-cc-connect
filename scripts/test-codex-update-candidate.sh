#!/usr/bin/env bash
set -Eeuo pipefail

: "${CODEX_CANDIDATE_PREFIX:?CODEX_CANDIDATE_PREFIX is required}"
: "${CODEX_CANDIDATE_VERSION:?CODEX_CANDIDATE_VERSION is required}"
: "${STACK_ENV:?STACK_ENV is required}"
: "${COMPOSE_FILE:?COMPOSE_FILE is required}"
: "${EXPECTED_COMPOSE_PROJECT:?EXPECTED_COMPOSE_PROJECT is required}"
: "${CONTRACT_PROJECT_ROOT:?CONTRACT_PROJECT_ROOT is required}"
: "${SCHOLARAIO_WORKSPACE_DIR:?SCHOLARAIO_WORKSPACE_DIR is required}"
: "${CONTRACT_PAPER_QUERY:?CONTRACT_PAPER_QUERY is required}"
: "${CONTRACT_WEB_QUERY:?CONTRACT_WEB_QUERY is required}"

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

COMPOSE_BIN=${COMPOSE_BIN:-/usr/bin/docker}
PODMAN_BIN=${PODMAN_BIN:-podman}
COMPOSE_OVERRIDE=${COMPOSE_OVERRIDE:-}
COMPOSE_SERVICE=${COMPOSE_SERVICE:-agent-gateway}
CODEX_CANDIDATE_EXECUTION_MODE=${CODEX_CANDIDATE_EXECUTION_MODE:-temporary-container}

[[ -d $CODEX_CANDIDATE_PREFIX ]] || { printf '%s\n' CODEX_CANDIDATE_PREFIX_UNAVAILABLE >&2; exit 1; }
[[ -x $CODEX_CANDIDATE_PREFIX/bin/codex ]] || { printf '%s\n' CODEX_CANDIDATE_BIN_UNAVAILABLE >&2; exit 1; }
[[ -r $STACK_ENV && -r $COMPOSE_FILE ]] || { printf '%s\n' CODEX_CANDIDATE_COMPOSE_CONFIG_UNAVAILABLE >&2; exit 1; }
[[ $(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$STACK_ENV" | tail -n 1) == "$EXPECTED_COMPOSE_PROJECT" ]] || {
  printf '%s\n' COMPOSE_PROJECT_MISMATCH >&2
  exit 1
}

gateway_env=$(sed -n 's/^GATEWAY_ENV_FILE=//p' "$STACK_ENV" | tail -n 1)
[[ -r $gateway_env ]] || { printf '%s\n' GATEWAY_ENV_FILE_UNAVAILABLE >&2; exit 1; }
grep -Eq '^FEISHU_CONNECTION_ENABLED=false$' "$gateway_env" || {
  printf '%s\n' CODEX_CANDIDATE_TEST_REQUIRES_FEISHU_DISABLED >&2
  exit 1
}

arguments=(compose --env-file "$STACK_ENV" -f "$COMPOSE_FILE")
if [[ -n $COMPOSE_OVERRIDE ]]; then
  [[ -r $COMPOSE_OVERRIDE ]] || { printf '%s\n' COMPOSE_OVERRIDE_UNAVAILABLE >&2; exit 1; }
  arguments+=(-f "$COMPOSE_OVERRIDE")
fi

validate_contract_output() {
  local contract_output=$1 contract_status=$2 required_result
  if (( contract_status != 0 )) || grep -Eq '^FAIL ' "$contract_output"; then
    printf '%s\n' CODEX_CANDIDATE_CONTRACT_FAILED >&2
    return 1
  fi
  for required_result in \
    'PASS paper_search' \
    'PASS web_search' \
    'PASS project_file_create_modify_delete'; do
    grep -Fqx "$required_result" "$contract_output" || {
      printf 'CODEX_CANDIDATE_CONTRACT_RESULT_MISSING=%s\n' "$required_result" >&2
      return 1
    }
  done
}

run_contract_in_running_gateway() {
  local container_id container_prefix contract_output contract_status actual_version
  command -v "$PODMAN_BIN" >/dev/null || { printf '%s\n' PODMAN_UNAVAILABLE >&2; return 1; }
  container_id=$("$COMPOSE_BIN" "${arguments[@]}" ps -q "$COMPOSE_SERVICE")
  [[ -n $container_id ]] || { printf '%s\n' CODEX_GATEWAY_CONTAINER_MISSING >&2; return 1; }
  [[ $("$PODMAN_BIN" inspect -f '{{.State.Status}}' "$container_id") == running ]] || {
    printf '%s\n' CODEX_GATEWAY_CONTAINER_NOT_RUNNING >&2
    return 1
  }
  container_prefix="/tmp/codex-update-candidate-${CODEX_CANDIDATE_VERSION}"
  contract_output=$(mktemp)
  cleanup_running_candidate() {
    "$PODMAN_BIN" exec "$container_id" rm -rf -- "$container_prefix" >/dev/null 2>&1 || true
    "$PODMAN_BIN" exec "$container_id" rm -rf -- /app/tests/acceptance >/dev/null 2>&1 || true
    rm -f "$contract_output"
  }
  trap cleanup_running_candidate EXIT
  "$PODMAN_BIN" exec "$container_id" rm -rf -- "$container_prefix"
  "$PODMAN_BIN" exec "$container_id" mkdir -p /app/tests
  "$PODMAN_BIN" cp "$ROOT/tests/acceptance" "$container_id:/app/tests/acceptance"
  "$PODMAN_BIN" exec "$container_id" mkdir -p "$container_prefix"
  "$PODMAN_BIN" cp "$CODEX_CANDIDATE_PREFIX/." "$container_id:$container_prefix"
  actual_version=$("$PODMAN_BIN" exec "$container_id" "$container_prefix/bin/codex" --version)
  [[ $actual_version == "codex-cli $CODEX_CANDIDATE_VERSION" ]] || {
    printf '%s\n' CODEX_CANDIDATE_CONTAINER_VERSION_MISMATCH >&2
    return 1
  }
  contract_status=0
  "$PODMAN_BIN" exec \
    -e CODEX_BIN="$container_prefix/bin/codex" \
    -e CONTRACT_PROJECT_ROOT="$CONTRACT_PROJECT_ROOT" \
    -e SCHOLARAIO_WORKSPACE_DIR="$SCHOLARAIO_WORKSPACE_DIR" \
    -e CONTRACT_PAPER_QUERY="$CONTRACT_PAPER_QUERY" \
    -e CONTRACT_WEB_QUERY="$CONTRACT_WEB_QUERY" \
    -e CONTRACT_DIAGNOSTICS=true \
    -e CODEX_PROVIDER_BRIDGE_DIAGNOSTICS=true \
    -e CODEX_PROVIDER_BRIDGE_PORT=18082 \
    "$container_id" node /app/tests/acceptance/run.mjs \
    >"$contract_output" 2>&1 || contract_status=$?
  cat "$contract_output"
  validate_contract_output "$contract_output" "$contract_status"
  cleanup_running_candidate
  trap - EXIT
}

if [[ $CODEX_CANDIDATE_EXECUTION_MODE == running-gateway ]]; then
  run_contract_in_running_gateway
  printf 'PASS codex_candidate_contract version=%s\n' "$CODEX_CANDIDATE_VERSION"
  exit 0
fi
[[ $CODEX_CANDIDATE_EXECUTION_MODE == temporary-container ]] || {
  printf '%s\n' CODEX_CANDIDATE_EXECUTION_MODE_INVALID >&2
  exit 1
}

temporary_override=$(mktemp)
trap 'rm -f "$temporary_override"' EXIT
cat >"$temporary_override" <<EOF
services:
  $COMPOSE_SERVICE:
    volumes:
      - $CODEX_CANDIDATE_PREFIX:/opt/codex:ro
EOF

arguments+=(-f "$temporary_override")

actual_version=$(
  "$COMPOSE_BIN" "${arguments[@]}" run --rm --no-deps --entrypoint /opt/codex/bin/codex \
    "$COMPOSE_SERVICE" --version
)
[[ $actual_version == "codex-cli $CODEX_CANDIDATE_VERSION" ]] || {
  printf '%s\n' CODEX_CANDIDATE_CONTAINER_VERSION_MISMATCH >&2
  exit 1
}

contract_output=$(mktemp)
trap 'rm -f "$temporary_override" "$contract_output"' EXIT
contract_status=0
"$COMPOSE_BIN" "${arguments[@]}" run --rm --no-deps \
  -v "$ROOT/tests/acceptance:/app/tests/acceptance:ro" \
  -e CODEX_BIN=/opt/codex/bin/codex \
  -e CONTRACT_PROJECT_ROOT \
  -e SCHOLARAIO_WORKSPACE_DIR \
  -e CONTRACT_PAPER_QUERY \
  -e CONTRACT_WEB_QUERY \
  -e CONTRACT_DIAGNOSTICS=true \
  -e CODEX_PROVIDER_BRIDGE_DIAGNOSTICS=true \
  --entrypoint node \
  "$COMPOSE_SERVICE" \
  tests/acceptance/run.mjs >"$contract_output" 2>&1 || contract_status=$?
cat "$contract_output"
validate_contract_output "$contract_output" "$contract_status"

printf 'PASS codex_candidate_contract version=%s\n' "$CODEX_CANDIDATE_VERSION"
