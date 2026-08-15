#!/usr/bin/env bash
set -Eeuo pipefail

: "${STACK_ENV:?STACK_ENV is required}"
: "${COMPOSE_FILE:?COMPOSE_FILE is required}"
: "${EXPECTED_COMPOSE_PROJECT:?EXPECTED_COMPOSE_PROJECT is required}"
COMPOSE_BIN=${COMPOSE_BIN:-/usr/bin/docker}
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}
export DOCKER_HOST=${DOCKER_HOST:-unix://$XDG_RUNTIME_DIR/podman/podman.sock}

output=
for argument in "$@"; do
  case $argument in
    --file=*) output=${argument#--file=} ;;
  esac
done
[[ -n $output ]] || { printf '%s\n' 'PG_DUMP_OUTPUT_REQUIRED' >&2; exit 2; }
[[ $(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$STACK_ENV" | tail -n 1) == "$EXPECTED_COMPOSE_PROJECT" ]] || {
  printf '%s\n' 'COMPOSE_PROJECT_MISMATCH' >&2
  exit 1
}

compose=("$COMPOSE_BIN" compose --env-file "$STACK_ENV" -f "$COMPOSE_FILE")
if [[ -n ${COMPOSE_OVERRIDE:-} ]]; then compose+=(-f "$COMPOSE_OVERRIDE"); fi
"${compose[@]}" config -q
temporary="${output}.partial"
trap 'rm -f "$temporary"' EXIT
"${compose[@]}" exec -T postgres sh -c 'rm -f -- "$PGDATA/-"; exec pg_dump --format=custom --username="$POSTGRES_USER" "$POSTGRES_DB"' >"$temporary"
test -s "$temporary"
mv "$temporary" "$output"
trap - EXIT
