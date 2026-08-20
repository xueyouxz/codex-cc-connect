#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=lib/platform.sh
source "$SCRIPT_ROOT/lib/platform.sh"

backup_stage=initialization
trap 'status=$?; printf "BACKUP_FAILED stage=%s exit=%s\n" "$backup_stage" "$status" >&2; exit "$status"' ERR

mode=${1:-}
if [[ $mode != --check && $mode != --plan && $mode != --run ]]; then
  printf 'usage: %s --check|--plan|--run\n' "$0" >&2
  exit 2
fi

: "${BACKUP_ROOT:?BACKUP_ROOT is required}"
: "${SCHOLARAIO_ROOT:?SCHOLARAIO_ROOT is required}"
: "${CODEX_HOME:?CODEX_HOME is required}"
: "${CODEX_NPM_PREFIX:?CODEX_NPM_PREFIX is required}"
: "${CONFIG_ROOT:?CONFIG_ROOT is required}"
: "${PGHOST:?PGHOST is required}"
: "${PGDATABASE:?PGDATABASE is required}"
: "${PGUSER:?PGUSER is required}"
RETENTION_DAYS=${RETENTION_DAYS:-14}
PG_DUMP_BIN=${PG_DUMP_BIN:-pg_dump}
case $RETENTION_DAYS in (*[!0-9]*|'') printf '%s\n' 'RETENTION_DAYS_INVALID' >&2; exit 2;; esac

backup_stage=preflight_directories
for directory in "$SCHOLARAIO_ROOT/data" "$SCHOLARAIO_ROOT/projects" "$CODEX_HOME" "$CODEX_NPM_PREFIX" "$CONFIG_ROOT"; do
  test -d "$directory" || { printf 'missing_directory=%s\n' "$directory" >&2; exit 1; }
done
command -v "$PG_DUMP_BIN" >/dev/null
command -v tar >/dev/null
platform_sha256_available || { printf '%s\n' 'SHA256_UNAVAILABLE' >&2; exit 1; }
if [[ $mode == --check ]]; then trap - ERR; printf '%s\n' 'PASS backup_check'; exit 0; fi

backup_id="gateway-$(date -u +%Y%m%dT%H%M%SZ)"
target="$BACKUP_ROOT/$backup_id"
printf 'backup_target=%s\nretention_days=%s\n' "$target" "$RETENTION_DAYS"
if [[ $mode == --plan ]]; then exit 0; fi

umask 077
backup_stage=create_target
mkdir -p "$BACKUP_ROOT"
test ! -e "$target" || { printf '%s\n' 'BACKUP_TARGET_EXISTS' >&2; exit 1; }
temporary=$(mktemp -d "$BACKUP_ROOT/.${backup_id}.XXXXXX")
trap 'rm -rf "$temporary"' EXIT
backup_stage=postgres_dump
"$PG_DUMP_BIN" --format=custom --file="$temporary/postgres.dump"
backup_stage=scholaraio_archive
tar -C "$SCHOLARAIO_ROOT" -czf "$temporary/scholaraio.tar.gz" data projects
backup_stage=codex_home_archive
tar -C "$(dirname "$CODEX_HOME")" -czf "$temporary/codex-home.tar.gz" "$(basename "$CODEX_HOME")"
backup_stage=codex_npm_archive
tar -C "$(dirname "$CODEX_NPM_PREFIX")" -czf "$temporary/codex-npm.tar.gz" "$(basename "$CODEX_NPM_PREFIX")"
backup_stage=config_archive
tar -C "$(dirname "$CONFIG_ROOT")" -czf "$temporary/config.tar.gz" "$(basename "$CONFIG_ROOT")"
backup_stage=manifest
printf 'schema_version=1\ncreated_at=%s\nretention_days=%s\n' "$(platform_iso_timestamp)" "$RETENTION_DAYS" >"$temporary/backup.meta"
(cd "$temporary" && : >SHA256SUMS && for file in postgres.dump scholaraio.tar.gz codex-home.tar.gz codex-npm.tar.gz config.tar.gz backup.meta; do
  printf '%s  %s\n' "$(platform_sha256 "$file")" "$file"
done >SHA256SUMS)
backup_stage=publish
mv "$temporary" "$target"
trap - EXIT
backup_stage=retention
find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -name 'gateway-*' -mtime "+$RETENTION_DAYS" -print0 | xargs -0r rm -rf --
trap - ERR
printf '%s\n' 'PASS backup_created'
