#!/usr/bin/env bash
set -Eeuo pipefail

if [[ ${1:-} != --run ]]; then
  printf 'usage: %s --run\n' "$0" >&2
  exit 2
fi

if [[ $(id -un) != zhangxueyou ]]; then
  printf '%s\n' '必须以 zhangxueyou 执行此脚本。' >&2
  exit 2
fi

GATEWAY_ENV=/etc/agent-gateway/gateway-test.env
temp_file=$(mktemp)
trap 'rm -f "$temp_file"' EXIT

sudo -n awk '
BEGIN {
  values["CODEX_PROVIDER_BRIDGE_ENABLED"] = "true"
  values["CODEX_PROVIDER_ID"] = "zjutvis"
  values["CODEX_PROVIDER_UPSTREAM_URL"] = "https://api.zjutvis.cn/v1"
  values["CODEX_PROVIDER_BRIDGE_PORT"] = "18081"
}
{
  key = $0
  sub(/=.*/, "", key)
  if (key in values) {
    if (!written[key]) {
      print key "=" values[key]
      written[key] = 1
    }
    next
  }
  print
}
END {
  for (key in values) {
    if (!written[key]) print key "=" values[key]
  }
}
' "$GATEWAY_ENV" >"$temp_file"

sudo -n install \
  --owner=root \
  --group=aiagent \
  --mode=0640 \
  "$temp_file" \
  "$GATEWAY_ENV"

printf 'PASS stage2_provider_bridge_configured\n'
