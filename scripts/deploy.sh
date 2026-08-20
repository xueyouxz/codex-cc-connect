#!/usr/bin/env bash
set -Eeuo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
if [[ ${1:-} == provider ]]; then
  shift
  exec "$SCRIPT_DIR/install-provider-persistence.sh" "$@"
fi
exec "$SCRIPT_DIR/prepare-stage5-production.sh" "$@"
