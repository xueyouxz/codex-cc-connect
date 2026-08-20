#!/usr/bin/env bash
set -Eeuo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
mode=${1:-}
if [[ $mode != --check && $mode != --plan && $mode != --run ]]; then
  printf 'usage: %s --check|--plan|--run\n' "$0" >&2
  exit 2
fi

SOURCE_ROOT=${SOURCE_ROOT:-}
TARGET_ROOT=${TARGET_ROOT:-}
TARGET_USER=${TARGET_USER:-}
TARGET_GROUP=${TARGET_GROUP:-}
MIGRATE_FIXTURE=${MIGRATE_FIXTURE:-false}

fail() { printf '%s\n' "$1" >&2; exit 1; }
required() { local name=$1 value=${2:-}; [[ -n $value ]] || fail "${name}_REQUIRED"; }
safe_target() {
  local value=$1 name=$2
  [[ $value == /* ]] || fail "${name}_MUST_BE_ABSOLUTE"
  [[ $value != / && $value != /home && $value != /root ]] || fail "${name}_TOO_BROAD"
  [[ $value != *..* ]] || fail "${name}_PATH_ESCAPE"
}

required SOURCE_ROOT "$SOURCE_ROOT"
required TARGET_ROOT "$TARGET_ROOT"
required TARGET_USER "$TARGET_USER"
required TARGET_GROUP "$TARGET_GROUP"
safe_target "$SOURCE_ROOT" SOURCE_ROOT
safe_target "$TARGET_ROOT" TARGET_ROOT
[[ $MIGRATE_FIXTURE == true || $MIGRATE_FIXTURE == false ]] || fail MIGRATE_FIXTURE_INVALID

if [[ $mode == --check ]]; then
  [[ -d $SOURCE_ROOT ]] || fail SOURCE_ROOT_UNAVAILABLE
  printf 'PASS migrate_check source=%s target=%s\n' "$SOURCE_ROOT" "$TARGET_ROOT"
  exit 0
fi

if [[ $mode == --plan ]]; then
  printf '%s\n' \
    "source_root=$SOURCE_ROOT" "target_root=$TARGET_ROOT" \
    "target_user=$TARGET_USER" "target_group=$TARGET_GROUP" \
    'impact=copy ScholarAIO workspace files and create a checksum manifest; source remains unchanged' \
    'acceptance=file count, SHA-256 manifest, refs/papers.json and database binding check' \
    'rollback=remove only the timestamped empty fixture target or restore from pre-migration backup' \
    'production_data=not modified by check/plan; real run requires separate administrator approval'
  exit 0
fi

[[ $MIGRATE_FIXTURE == true ]] || fail MIGRATE_RUN_REQUIRES_ADMIN_APPROVAL
[[ -d $SOURCE_ROOT ]] || fail SOURCE_ROOT_UNAVAILABLE
test ! -e "$TARGET_ROOT" || fail MIGRATE_TARGET_EXISTS
mkdir -p "$TARGET_ROOT"
cp -a "$SOURCE_ROOT/." "$TARGET_ROOT/"
(cd "$TARGET_ROOT" && find . -type f -print | LC_ALL=C sort | while IFS= read -r file; do shasum -a 256 "$file"; done >SHA256SUMS)
printf 'PASS migrate_fixture source=%s target=%s\n' "$SOURCE_ROOT" "$TARGET_ROOT"
