#!/usr/bin/env bash
set -Eeuo pipefail

: "${STACK_ENV:?STACK_ENV is required}"
: "${COMPOSE_FILE:?COMPOSE_FILE is required}"
: "${EXPECTED_COMPOSE_PROJECT:?EXPECTED_COMPOSE_PROJECT is required}"
: "${RESTORE_DATABASE_NAME:?RESTORE_DATABASE_NAME is required}"
COMPOSE_BIN=${COMPOSE_BIN:-/usr/bin/docker}
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}
export DOCKER_HOST=${DOCKER_HOST:-unix://$XDG_RUNTIME_DIR/podman/podman.sock}

(( $# > 0 )) || { printf '%s\n' 'PG_RESTORE_FILE_REQUIRED' >&2; exit 2; }
backup_file=${!#}
[[ -f $backup_file ]] || { printf '%s\n' 'PG_RESTORE_FILE_REQUIRED' >&2; exit 2; }
[[ $RESTORE_DATABASE_NAME =~ ^stage4_restore_[a-z0-9_]+$ ]] || { printf '%s\n' 'RESTORE_DATABASE_NAME_INVALID' >&2; exit 2; }
[[ $(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$STACK_ENV" | tail -n 1) == "$EXPECTED_COMPOSE_PROJECT" ]] || {
  printf '%s\n' 'COMPOSE_PROJECT_MISMATCH' >&2
  exit 1
}

compose=("$COMPOSE_BIN" compose --env-file "$STACK_ENV" -f "$COMPOSE_FILE")
if [[ -n ${COMPOSE_OVERRIDE:-} ]]; then compose+=(-f "$COMPOSE_OVERRIDE"); fi
"${compose[@]}" config -q
"${compose[@]}" exec -T \
  -e RESTORE_DATABASE_NAME="$RESTORE_DATABASE_NAME" \
  postgres sh -c 'exec pg_restore --exit-on-error --no-owner --no-privileges --username="$POSTGRES_USER" --dbname="$RESTORE_DATABASE_NAME" -' <"$backup_file"
