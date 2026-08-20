#!/usr/bin/env bash
set -Eeuo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
RUNNER="$ROOT/tests/acceptance/stage4Capacity.mjs"

case ${1:-} in
  --check)
    node --check "$RUNNER"
    node "$RUNNER" --dry-run >/dev/null
    printf '%s\n' 'PASS stage4_capacity_source'
    ;;
  --dry-run)
    node "$RUNNER" --dry-run
    ;;
  --run)
    exec node "$RUNNER"
    ;;
  *)
    printf 'usage: %s --check|--dry-run|--run\n' "$0" >&2
    exit 2
    ;;
esac
