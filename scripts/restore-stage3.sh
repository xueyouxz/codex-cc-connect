#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=lib/platform.sh
source "$SCRIPT_ROOT/lib/platform.sh"

mode=${1:-}
if [[ $mode != --check && $mode != --plan && $mode != --run ]]; then
  printf 'usage: %s --check|--plan|--run\n' "$0" >&2
  exit 2
fi

: "${BACKUP_DIR:?BACKUP_DIR is required}"
: "${RESTORE_SCHOLARAIO_ROOT:?RESTORE_SCHOLARAIO_ROOT is required}"
: "${RESTORE_CODEX_HOME:?RESTORE_CODEX_HOME is required}"
: "${RESTORE_CODEX_NPM_PREFIX:?RESTORE_CODEX_NPM_PREFIX is required}"
: "${RESTORE_CONFIG_ROOT:?RESTORE_CONFIG_ROOT is required}"
: "${PGHOST:?PGHOST is required}"
: "${PGDATABASE:?PGDATABASE is required}"
: "${PGUSER:?PGUSER is required}"
PSQL_BIN=${PSQL_BIN:-psql}
PG_RESTORE_BIN=${PG_RESTORE_BIN:-pg_restore}

for file in postgres.dump scholaraio.tar.gz codex-home.tar.gz codex-npm.tar.gz config.tar.gz backup.meta SHA256SUMS; do
  test -f "$BACKUP_DIR/$file" || { printf 'missing_backup_file=%s\n' "$file" >&2; exit 1; }
done
platform_sha256_manifest_check "$BACKUP_DIR/SHA256SUMS" "$BACKUP_DIR" || {
  printf '%s\n' 'BACKUP_MANIFEST_INVALID' >&2
  exit 1
}
command -v "$PG_RESTORE_BIN" >/dev/null
command -v "$PSQL_BIN" >/dev/null
table_count=$("$PSQL_BIN" --tuples-only --no-align --command="SELECT count(*) FROM pg_catalog.pg_tables WHERE schemaname = 'public'" | tr -d '[:space:]')
if [[ $table_count != 0 ]]; then
  printf '%s\n' 'restore_database_not_empty' >&2
  exit 1
fi
for target in "$RESTORE_SCHOLARAIO_ROOT" "$RESTORE_CODEX_HOME" "$RESTORE_CODEX_NPM_PREFIX" "$RESTORE_CONFIG_ROOT"; do
  if [[ -e $target ]]; then
    test -d "$target" && test -z "$(find "$target" -mindepth 1 -maxdepth 1 -print -quit)" || {
      printf 'restore_target_not_empty=%s\n' "$target" >&2
      exit 1
    }
  fi
done
printf 'restore_backup=%s\n' "$BACKUP_DIR"
if [[ $mode == --check || $mode == --plan ]]; then printf '%s\n' 'PASS restore_check'; exit 0; fi

mkdir -p "$RESTORE_SCHOLARAIO_ROOT" "$(dirname "$RESTORE_CODEX_HOME")" "$(dirname "$RESTORE_CODEX_NPM_PREFIX")" "$(dirname "$RESTORE_CONFIG_ROOT")"
tar -C "$RESTORE_SCHOLARAIO_ROOT" -xzf "$BACKUP_DIR/scholaraio.tar.gz"
tar -C "$(dirname "$RESTORE_CODEX_HOME")" -xzf "$BACKUP_DIR/codex-home.tar.gz"
tar -C "$(dirname "$RESTORE_CODEX_NPM_PREFIX")" -xzf "$BACKUP_DIR/codex-npm.tar.gz"
tar -C "$(dirname "$RESTORE_CONFIG_ROOT")" -xzf "$BACKUP_DIR/config.tar.gz"
"$PG_RESTORE_BIN" --exit-on-error --no-owner --no-privileges --dbname="$PGDATABASE" "$BACKUP_DIR/postgres.dump"
printf '%s\n' 'PASS restore_completed'
