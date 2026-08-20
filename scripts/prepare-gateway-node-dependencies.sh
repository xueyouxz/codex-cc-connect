#!/usr/bin/env bash
set -Eeuo pipefail

mode=${1:---check}
if [[ $mode != --check && $mode != --plan && $mode != --run ]]; then
  printf 'usage: %s --check|--plan|--run\n' "$0" >&2
  exit 2
fi

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
EXPECTED_SDK_VERSION=1.73.0

check_files() {
  test -r "$ROOT/package.json"
  test -r "$ROOT/package-lock.json"
  node -e '
    const packageJson = require(process.argv[1]);
    const lock = require(process.argv[2]);
    if (packageJson.dependencies?.["@larksuiteoapi/node-sdk"] !== "^1.73.0") process.exit(1);
    if (lock.packages?.["node_modules/@larksuiteoapi/node-sdk"]?.version !== "1.73.0") process.exit(1);
  ' "$ROOT/package.json" "$ROOT/package-lock.json"
}

check_files
if [[ $mode == --plan ]]; then
  printf 'target=%s/node_modules\n' "$ROOT"
  printf 'sdk=@larksuiteoapi/node-sdk@%s\n' "$EXPECTED_SDK_VERSION"
  printf 'command=npm ci --omit=dev --ignore-scripts --no-audit --no-fund\n'
  printf 'impact=replace local node_modules only; no service or production configuration changes\n'
  exit 0
fi

if [[ $mode == --run ]]; then
  cd "$ROOT"
  npm ci --omit=dev --ignore-scripts --no-audit --no-fund
fi

test -r "$ROOT/node_modules/@larksuiteoapi/node-sdk/package.json"
actual_version=$(node -p "require('$ROOT/node_modules/@larksuiteoapi/node-sdk/package.json').version")
[[ $actual_version == "$EXPECTED_SDK_VERSION" ]]
(
  cd "$ROOT"
  npm ls --omit=dev --depth=0 >/dev/null
)
printf 'PASS gateway_node_dependencies sdk_version=%s\n' "$actual_version"
