#!/usr/bin/env bash
set -Eeuo pipefail

if [[ ${1:-} != --run ]]; then
  printf 'usage: %s --run\n' "$0" >&2
  exit 2
fi
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$ROOT"
bash scripts/accept-stage2.sh --run
STAGE3_GATEWAY_URL=http://127.0.0.1:18080 node src/agent_gateway/contracts/stage3Acceptance.mjs
npm test
npm run contracts:dry-run
printf '%s\n' 'PASS stage3_acceptance'
