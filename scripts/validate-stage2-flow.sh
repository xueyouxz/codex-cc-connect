#!/usr/bin/env bash
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
RUNNER="$ROOT/src/agent_gateway/contracts/stage2Flow.mjs"

case "${1:-}" in
  --check)
    node --check "$RUNNER"
    node "$RUNNER" --dry-run >/dev/null
    echo "PASS: stage 2 flow contract source"
    ;;
  --dry-run)
    node "$RUNNER" --dry-run
    ;;
  --run)
    node "$RUNNER"
    ;;
  *)
    echo "usage: $0 --check|--dry-run|--run" >&2
    exit 2
    ;;
esac
