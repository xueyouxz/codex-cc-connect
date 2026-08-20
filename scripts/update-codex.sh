#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=lib/platform.sh
source "$SCRIPT_ROOT/lib/platform.sh"

PACKAGE_NAME=${CODEX_NPM_PACKAGE:-@openai/codex}
NPM_BIN=${NPM_BIN:-npm}
COMPOSE_BIN=${COMPOSE_BIN:-/usr/bin/docker}
CURL_BIN=${CURL_BIN:-curl}
CODEX_NPM_PREFIX=${CODEX_NPM_PREFIX:-}
CODEX_UPDATE_ROOT=${CODEX_UPDATE_ROOT:-}
STACK_ENV=${STACK_ENV:-}
COMPOSE_FILE=${COMPOSE_FILE:-}
COMPOSE_OVERRIDE=${COMPOSE_OVERRIDE:-}
COMPOSE_SERVICE=${COMPOSE_SERVICE:-agent-gateway}
EXPECTED_COMPOSE_PROJECT=${EXPECTED_COMPOSE_PROJECT:-}
GATEWAY_HEALTH_URL=${GATEWAY_HEALTH_URL:-http://127.0.0.1:18080/health/ready}
HEALTH_ATTEMPTS=${HEALTH_ATTEMPTS:-30}
HEALTH_INTERVAL_SECONDS=${HEALTH_INTERVAL_SECONDS:-2}

usage() {
  cat >&2 <<'EOF'
usage:
  update-codex.sh check <latest|version>
  update-codex.sh install <latest|version>
  update-codex.sh test <latest|version>
  update-codex.sh apply <latest|version>
  update-codex.sh rollback
EOF
}

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

require_common() {
  [[ -n $CODEX_NPM_PREFIX ]] || fail CODEX_NPM_PREFIX_REQUIRED
  if [[ -z $CODEX_UPDATE_ROOT ]]; then
    CODEX_UPDATE_ROOT="$(dirname "$CODEX_NPM_PREFIX")/.codex-updates"
  fi
  [[ $CODEX_NPM_PREFIX == /* ]] || fail CODEX_NPM_PREFIX_MUST_BE_ABSOLUTE
  [[ $CODEX_UPDATE_ROOT == /* ]] || fail CODEX_UPDATE_ROOT_MUST_BE_ABSOLUTE
  [[ $CODEX_UPDATE_ROOT != "$CODEX_NPM_PREFIX" ]] || fail CODEX_UPDATE_ROOT_INVALID
  command -v "$NPM_BIN" >/dev/null || fail NPM_UNAVAILABLE
}

validate_requested_version() {
  local requested=$1
  [[ $requested == latest || $requested =~ ^[0-9]+\.[0-9]+\.[0-9]+([+-][0-9A-Za-z.-]+)?$ ]] ||
    fail CODEX_REQUESTED_VERSION_INVALID
}

resolve_requested_version() {
  local requested=$1 resolved
  validate_requested_version "$requested"
  resolved=$(
    "$NPM_BIN" view "${PACKAGE_NAME}@${requested}" version --json |
      tr -d '"[:space:]'
  )
  [[ $resolved =~ ^[0-9]+\.[0-9]+\.[0-9]+([+-][0-9A-Za-z.-]+)?$ ]] ||
    fail CODEX_RESOLVED_VERSION_INVALID
  printf '%s\n' "$resolved"
}

release_path() {
  printf '%s/releases/%s\n' "$CODEX_UPDATE_ROOT" "$1"
}

verify_prefix_version() {
  local prefix=$1 expected=$2 actual
  [[ -x $prefix/bin/codex ]] || fail CODEX_BINARY_MISSING
  actual=$("$prefix/bin/codex" --version)
  [[ $actual == "codex-cli $expected" ]] || fail CODEX_VERSION_MISMATCH
}

binary_checksum() {
  platform_sha256 "$1/bin/codex"
}

check_command() {
  local requested=$1 resolved
  require_common
  resolved=$(resolve_requested_version "$requested")
  printf 'requested_version=%s\nresolved_version=%s\n' "$requested" "$resolved"
}

install_command() {
  local requested=$1 resolved release temporary
  require_common
  resolved=$(resolve_requested_version "$requested")
  release=$(release_path "$resolved")
  mkdir -p "$CODEX_UPDATE_ROOT/releases"
  if [[ -d $release ]]; then
    verify_prefix_version "$release" "$resolved"
    printf 'PASS codex_install_existing version=%s\n' "$resolved"
    return
  fi
  temporary=$(mktemp -d "$CODEX_UPDATE_ROOT/.install-${resolved}.XXXXXX")
  trap 'rm -rf "$temporary"' EXIT
  "$NPM_BIN" install --global --prefix "$temporary" "${PACKAGE_NAME}@${resolved}"
  verify_prefix_version "$temporary" "$resolved"
  mv "$temporary" "$release"
  trap - EXIT
  printf 'PASS codex_install version=%s\n' "$resolved"
}

test_command() {
  local requested=$1 resolved release checksum
  require_common
  resolved=$(resolve_requested_version "$requested")
  release=$(release_path "$resolved")
  [[ -d $release ]] || fail CODEX_RELEASE_NOT_INSTALLED
  verify_prefix_version "$release" "$resolved"
  [[ -n ${CODEX_UPDATE_TEST_COMMAND:-} ]] || fail CODEX_UPDATE_TEST_COMMAND_REQUIRED
  [[ -x $CODEX_UPDATE_TEST_COMMAND ]] || fail CODEX_UPDATE_TEST_COMMAND_UNAVAILABLE
  rm -f "$release/.contract-passed"
  CODEX_CANDIDATE_BIN="$release/bin/codex" \
    CODEX_CANDIDATE_PREFIX="$release" \
    CODEX_CANDIDATE_VERSION="$resolved" \
    "$CODEX_UPDATE_TEST_COMMAND"
  checksum=$(binary_checksum "$release")
  umask 077
  printf 'version=%s\nchecksum=%s\ntested_at=%s\n' \
    "$resolved" "$checksum" "$(platform_iso_timestamp)" >"$release/.contract-passed"
  printf 'PASS codex_test version=%s\n' "$resolved"
}

load_stack_value() {
  local key=$1
  sed -n "s/^${key}=//p" "$STACK_ENV" | tail -n 1
}

require_apply_environment() {
  require_common
  [[ -n $STACK_ENV && -r $STACK_ENV ]] || fail STACK_ENV_UNAVAILABLE
  [[ -n $COMPOSE_FILE && -r $COMPOSE_FILE ]] || fail COMPOSE_FILE_UNAVAILABLE
  [[ -n $EXPECTED_COMPOSE_PROJECT ]] || fail EXPECTED_COMPOSE_PROJECT_REQUIRED
  [[ $(load_stack_value COMPOSE_PROJECT_NAME) == "$EXPECTED_COMPOSE_PROJECT" ]] ||
    fail COMPOSE_PROJECT_MISMATCH
  [[ $(load_stack_value CODEX_NPM_ROOT) == "$CODEX_NPM_PREFIX" ]] ||
    fail CODEX_PREFIX_STACK_MISMATCH
  [[ $HEALTH_ATTEMPTS =~ ^[1-9][0-9]*$ ]] || fail HEALTH_ATTEMPTS_INVALID
  [[ $HEALTH_INTERVAL_SECONDS =~ ^[0-9]+$ ]] || fail HEALTH_INTERVAL_INVALID
  command -v "$COMPOSE_BIN" >/dev/null || fail COMPOSE_UNAVAILABLE
  command -v "$CURL_BIN" >/dev/null || fail CURL_UNAVAILABLE
  platform_sha256_available || fail SHA256SUM_UNAVAILABLE
}

compose() {
  local arguments=(compose --env-file "$STACK_ENV" -f "$COMPOSE_FILE")
  if [[ -n $COMPOSE_OVERRIDE ]]; then
    [[ -r $COMPOSE_OVERRIDE ]] || fail COMPOSE_OVERRIDE_UNAVAILABLE
    arguments+=(-f "$COMPOSE_OVERRIDE")
  fi
  "$COMPOSE_BIN" "${arguments[@]}" "$@"
}

wait_ready() {
  local attempt
  for attempt in $(seq 1 "$HEALTH_ATTEMPTS"); do
    if "$CURL_BIN" --fail --silent --show-error "$GATEWAY_HEALTH_URL" >/dev/null; then
      return
    fi
    sleep "$HEALTH_INTERVAL_SECONDS"
  done
  fail GATEWAY_HEALTH_TIMEOUT
}

verify_running_version() {
  local expected=$1 actual
  actual=$(compose exec -T "$COMPOSE_SERVICE" /opt/codex/bin/codex --version)
  [[ $actual == "codex-cli $expected" ]] || fail RUNNING_CODEX_VERSION_MISMATCH
}

start_gateway() {
  compose up -d --no-deps --force-recreate "$COMPOSE_SERVICE"
  wait_ready
}

write_state() {
  local current=$1 previous=$2 backup=$3
  umask 077
  cat >"$CODEX_UPDATE_ROOT/current.env" <<EOF
CURRENT_VERSION=$current
PREVIOUS_VERSION=$previous
PREVIOUS_BACKUP=$backup
APPLIED_AT=$(platform_iso_timestamp)
EOF
}

move_directory_contents() {
  local source=$1 target=$2
  local entries=()
  mkdir -p "$target"
  shopt -s dotglob nullglob
  entries=("$source"/*)
  if ((${#entries[@]} > 0)); then
    mv -- "${entries[@]}" "$target/"
  fi
  shopt -u dotglob nullglob
}

restore_backup_after_failure() {
  local backup=$1 failed_prefix
  failed_prefix="$CODEX_UPDATE_ROOT/failed-$(date -u +%Y%m%dT%H%M%SZ)-$$"
  compose stop "$COMPOSE_SERVICE" >/dev/null 2>&1 || true
  mkdir -p "$CODEX_NPM_PREFIX" "$failed_prefix"
  move_directory_contents "$CODEX_NPM_PREFIX" "$failed_prefix"
  if [[ -d $backup ]]; then
    move_directory_contents "$backup" "$CODEX_NPM_PREFIX"
  fi
  start_gateway >/dev/null 2>&1 || true
}

apply_command() {
  local requested=$1 resolved release marker expected_checksum actual_checksum
  local previous_version backup status
  require_apply_environment
  resolved=$(resolve_requested_version "$requested")
  release=$(release_path "$resolved")
  marker="$release/.contract-passed"
  [[ -r $marker ]] || fail CODEX_RELEASE_NOT_TESTED
  expected_checksum=$(sed -n 's/^checksum=//p' "$marker")
  actual_checksum=$(binary_checksum "$release")
  [[ -n $expected_checksum && $expected_checksum == "$actual_checksum" ]] ||
    fail CODEX_TEST_MARKER_INVALID
  [[ -d $CODEX_NPM_PREFIX ]] || fail CODEX_CURRENT_PREFIX_MISSING
  previous_version=$("$CODEX_NPM_PREFIX/bin/codex" --version | sed 's/^codex-cli //')
  [[ $previous_version =~ ^[0-9]+\.[0-9]+\.[0-9]+([+-][0-9A-Za-z.-]+)?$ ]] ||
    fail CODEX_CURRENT_VERSION_INVALID
  backup="$CODEX_UPDATE_ROOT/rollback-${previous_version}-$(date -u +%Y%m%dT%H%M%SZ)-$$"
  mkdir -p "$backup"
  compose config -q
  compose stop "$COMPOSE_SERVICE"
  if (
    move_directory_contents "$CODEX_NPM_PREFIX" "$backup"
    cp -a "$release/." "$CODEX_NPM_PREFIX/"
    start_gateway
    verify_running_version "$resolved"
  ); then
    status=0
  else
    status=$?
    restore_backup_after_failure "$backup"
    printf '%s\n' CODEX_APPLY_FAILED_ROLLED_BACK >&2
    return "$status"
  fi
  write_state "$resolved" "$previous_version" "$backup"
  printf 'PASS codex_apply previous=%s current=%s\n' "$previous_version" "$resolved"
}

rollback_command() {
  local current previous backup failed_prefix
  require_apply_environment
  [[ -r $CODEX_UPDATE_ROOT/current.env ]] || fail CODEX_ROLLBACK_STATE_MISSING
  current=$(sed -n 's/^CURRENT_VERSION=//p' "$CODEX_UPDATE_ROOT/current.env")
  previous=$(sed -n 's/^PREVIOUS_VERSION=//p' "$CODEX_UPDATE_ROOT/current.env")
  backup=$(sed -n 's/^PREVIOUS_BACKUP=//p' "$CODEX_UPDATE_ROOT/current.env")
  [[ -n $current && -n $previous && -n $backup ]] || fail CODEX_ROLLBACK_STATE_INVALID
  [[ -d $backup ]] || fail CODEX_ROLLBACK_BACKUP_MISSING
  verify_prefix_version "$backup" "$previous"
  failed_prefix="$CODEX_UPDATE_ROOT/rolled-back-${current}-$(date -u +%Y%m%dT%H%M%SZ)-$$"
  mkdir -p "$failed_prefix"
  compose config -q
  compose stop "$COMPOSE_SERVICE"
  if ! (
    move_directory_contents "$CODEX_NPM_PREFIX" "$failed_prefix"
    move_directory_contents "$backup" "$CODEX_NPM_PREFIX"
    start_gateway
    verify_running_version "$previous"
  ); then
    compose stop "$COMPOSE_SERVICE" >/dev/null 2>&1 || true
    move_directory_contents "$CODEX_NPM_PREFIX" "$backup"
    move_directory_contents "$failed_prefix" "$CODEX_NPM_PREFIX"
    start_gateway >/dev/null 2>&1 || true
    fail CODEX_ROLLBACK_FAILED_CURRENT_RESTORED
  fi
  rm -f "$CODEX_UPDATE_ROOT/current.env"
  printf 'PASS codex_rollback previous=%s restored=%s\n' "$current" "$previous"
}

command_name=${1:-}
case $command_name in
  check|install|test|apply)
    [[ $# == 2 ]] || { usage; exit 2; }
    "${command_name}_command" "$2"
    ;;
  rollback)
    [[ $# == 1 ]] || { usage; exit 2; }
    rollback_command
    ;;
  *)
    usage
    exit 2
    ;;
esac
