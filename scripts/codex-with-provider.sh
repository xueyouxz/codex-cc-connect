#!/usr/bin/env bash
set -Eeuo pipefail

PROVIDER_ENV_FILE=${PROVIDER_ENV_FILE:-/etc/agent-gateway/provider.env}
CODEX_REAL_BIN=${CODEX_REAL_BIN:-/lv_home/ai-agent/codex-npm/bin/codex}
PROVIDER_ENV_KEY=${PROVIDER_ENV_KEY:-ZJUTVIS_API_KEY}

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

file_mode_octal() {
  local target=$1
  local mode

  if mode=$(stat -c '%a' "$target" 2>/dev/null); then
    printf '%s\n' "$mode"
    return
  fi
  if mode=$(stat -f '%Lp' "$target" 2>/dev/null); then
    printf '%s\n' "$mode"
    return
  fi
  return 1
}

[[ $PROVIDER_ENV_KEY =~ ^[A-Z_][A-Z0-9_]*$ ]] || fail CODEX_PROVIDER_ENV_KEY_INVALID
[[ -f $PROVIDER_ENV_FILE && ! -L $PROVIDER_ENV_FILE && -r $PROVIDER_ENV_FILE ]] || fail CODEX_PROVIDER_ENV_FILE_UNAVAILABLE
[[ -x $CODEX_REAL_BIN ]] || fail CODEX_BIN_UNAVAILABLE

file_mode=$(file_mode_octal "$PROVIDER_ENV_FILE") || fail CODEX_PROVIDER_ENV_FILE_METADATA_UNAVAILABLE
[[ $file_mode =~ ^[0-7]{3,4}$ ]] || fail CODEX_PROVIDER_ENV_FILE_METADATA_INVALID
group_mode=${file_mode: -2:1}
other_mode=${file_mode: -1}
(( (10#$group_mode == 0 || 10#$group_mode == 4) && 10#$other_mode == 0 )) || fail CODEX_PROVIDER_ENV_FILE_PERMISSIONS_INVALID

credential=$(awk -v key="$PROVIDER_ENV_KEY" '
  index($0, key "=") == 1 {
    value = substr($0, length(key) + 2)
    count += 1
  }
  END {
    if (count == 1 && length(value) > 0) {
      printf "%s", value
    } else {
      exit 1
    }
  }
' "$PROVIDER_ENV_FILE") || fail CODEX_PROVIDER_CREDENTIAL_INVALID

export "$PROVIDER_ENV_KEY=$credential"
unset credential
exec "$CODEX_REAL_BIN" "$@"
