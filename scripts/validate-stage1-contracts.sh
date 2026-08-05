#!/usr/bin/env bash
set -euo pipefail

case ${1:-} in
  --dry-run)
    exec node src/agent_gateway/contracts/run.mjs --dry-run
    ;;
  --check)
    node --check src/agent_gateway/contracts/codexCapabilities.mjs
    node --check src/agent_gateway/contracts/run.mjs
    npm test >/dev/null
    printf '%s\n' 'PASS stage1 contract sources'
    ;;
  --run)
    [[ -f /run/.containerenv ]] || {
      printf '%s\n' 'BLOCKED: RUN_INSIDE_GATEWAY_CONTAINER' >&2
      exit 1
    }
    cd /app
    exec node src/agent_gateway/contracts/run.mjs
    ;;
  *)
    printf 'usage: %s --dry-run|--check|--run\n' "$0" >&2
    exit 2
    ;;
esac
