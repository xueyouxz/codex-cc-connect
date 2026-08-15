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

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
STACK_ENV=/etc/agent-gateway/stack-test.env
GATEWAY_ENV=/etc/agent-gateway/gateway-test.env
STATE_FILE=/tmp/stage2-acceptance-state.json
LOG_FILE=$(mktemp /tmp/stage2-acceptance-gateway.XXXXXX.log)
temp_file=$(mktemp)
acceptance_succeeded=false
cleanup() {
  rm -f "$temp_file"
  if [[ $acceptance_succeeded == true ]]; then
    rm -f "$LOG_FILE" "$STATE_FILE"
  else
    if [[ ! -s $LOG_FILE ]]; then
      (
        cd /tmp
        sudo -n -u aiagent /bin/bash -c '
        set -Eeuo pipefail
        export HOME=/home/aiagent
        export XDG_RUNTIME_DIR=/run/user/1036
        export DOCKER_HOST=unix:///run/user/1036/podman/podman.sock
        /usr/bin/docker compose \
          --env-file /etc/agent-gateway/stack-test.env \
          -f /etc/agent-gateway/compose.yaml \
          -f /lv_home/ai-agent/build/stage2-podman34.override.yaml \
          logs --no-color agent-gateway
        '
      ) >"$LOG_FILE" 2>&1 || true
    fi
    if [[ -s $STATE_FILE ]]; then
      printf 'acceptance_state_preserved=%s\n' "$STATE_FILE" >&2
    else
      printf '%s\n' 'acceptance_state_unavailable=prepare_incomplete' >&2
    fi
    if [[ -s $LOG_FILE ]]; then
      printf 'acceptance_log_preserved=%s\n' "$LOG_FILE" >&2
    else
      printf '%s\n' 'acceptance_log_unavailable=gateway_log_empty' >&2
    fi
  fi
}
trap cleanup EXIT
umask 077

sudo -n true

set_value() {
  local file=$1
  local key=$2
  local value=$3
  sudo -n awk -v key="$key" -v value="$value" '
  BEGIN { replaced = 0 }
  {
    current = $0
    sub(/=.*/, "", current)
    if (current == key) {
      if (!replaced) print key "=" value
      replaced = 1
      next
    }
    print
  }
  END {
    if (!replaced) print key "=" value
  }
  ' "$file" >"$temp_file"
  sudo -n install --owner=root --group=aiagent --mode=0640 "$temp_file" "$file"
  : >"$temp_file"
}

set_value "$STACK_ENV" MAX_CONCURRENT_CODEX_PROCESSES 2
set_value "$STACK_ENV" MAX_QUEUED_JOBS 3
set_value "$GATEWAY_ENV" TEST_DELIVERY_RETRY_SECONDS 60

cd "$ROOT"
bash scripts/build-stage2-test-gateway.sh --run
bash scripts/reset-stage2-test-database.sh --run
bash scripts/rebuild-stage2-test-stack.sh --run

STAGE2_GATEWAY_URL=http://127.0.0.1:18080 \
  bash scripts/validate-stage2-flow.sh --run

STAGE2_GATEWAY_URL=http://127.0.0.1:18080 \
STAGE2_ACCEPTANCE_STATE="$STATE_FILE" \
  node src/agent_gateway/contracts/stage2Acceptance.mjs --prepare

bash scripts/rebuild-stage2-test-stack.sh --run

STAGE2_GATEWAY_URL=http://127.0.0.1:18080 \
STAGE2_ACCEPTANCE_STATE="$STATE_FILE" \
  node src/agent_gateway/contracts/stage2Acceptance.mjs --verify

(
  cd /tmp
  sudo -n -u aiagent /bin/bash -c '
  set -Eeuo pipefail
  export HOME=/home/aiagent
  export XDG_RUNTIME_DIR=/run/user/1036
  export DOCKER_HOST=unix:///run/user/1036/podman/podman.sock
  /usr/bin/docker compose \
    --env-file /etc/agent-gateway/stack-test.env \
    -f /etc/agent-gateway/compose.yaml \
    -f /lv_home/ai-agent/build/stage2-podman34.override.yaml \
    logs --no-color agent-gateway
  '
) >"$LOG_FILE"

python3 - "$LOG_FILE" <<'PY'
import re
import sys

path = sys.argv[1]
text = open(path, encoding="utf-8", errors="replace").read()
rules = {
    "TEST_EXTERNAL_ID": r"stage2-accept-",
    "TEST_MESSAGE_BODY": r"STAGE2_(?:OUTBOX|QUEUED|FRESH|USER|ACCEPT)",
    "PROVIDER_SECRET": r"ZJUTVIS_API_KEY\s*=",
    "DATABASE_SECRET": r"DATABASE_PASSWORD\s*=",
    "AUTHORIZATION_HEADER": r"Authorization\s*:",
    "RAW_PROMPT_FIELD": r'"prompt"\s*:',
}
failed = [name for name, pattern in rules.items() if re.search(pattern, text)]
if failed:
    for name in failed:
        print(f"FAIL log_scan {path} {name}")
    raise SystemExit(1)
print("PASS log_redaction")
PY

test "$(systemctl is-active ai-agent.service)" = active
test "$(systemctl is-enabled ai-agent.service)" = enabled
printf '%s\n' 'PASS production_consumer_unchanged'

set_value "$STACK_ENV" MAX_QUEUED_JOBS 20
set_value "$GATEWAY_ENV" TEST_DELIVERY_RETRY_SECONDS 5
bash scripts/rebuild-stage2-test-stack.sh --run

printf '%s\n' 'PASS stage2_acceptance'
acceptance_succeeded=true
