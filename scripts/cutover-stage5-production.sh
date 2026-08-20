#!/usr/bin/env bash
set -Eeuo pipefail

mode=${1:-}
action=${2:-}
if [[ $mode != --check && $mode != --plan && $mode != --run ]]; then
  printf 'usage: %s --check|--plan|--run cutover|rollback\n' "$0" >&2
  exit 2
fi
if [[ $action != cutover && $action != rollback ]]; then
  printf 'usage: %s --check|--plan|--run cutover|rollback\n' "$0" >&2
  exit 2
fi

CONFIG_ROOT=/etc/agent-gateway
LIBEXEC=/usr/local/libexec/agent-gateway
HEALTH_URL=http://127.0.0.1:18080

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

[[ $(id -un) == zhangxueyou ]] || fail MAINTAINER_IDENTITY_REQUIRED
if [[ $mode == --plan ]]; then
  cat <<EOF
action=$action
old_consumer=ai-agent.service
new_consumer=agent-gateway-compose.service
test_stack=codex-cc-connect-test
maintenance_window_required=true
unfinished_tasks=operator confirms no active task before cutover; interrupted tasks are not replayed automatically
message_compensation=preserve durable outbox; after rollback users inspect project state before /retry
acceptance=$HEALTH_URL/health/ready, single active consumer, real Feishu /new and Codex smoke
failure_condition=new Gateway not ready within 120 seconds or old and new consumers overlap
rollback=stop new Gateway, start ai-agent.service, preserve new PostgreSQL and ScholarAIO data
host_reboot_acceptance=deferred to project closeout task 6.5
EOF
  exit 0
fi

for file in "$CONFIG_ROOT/stack.env" "$CONFIG_ROOT/gateway.env" \
  "$CONFIG_ROOT/postgres.env" "$CONFIG_ROOT/operations.env" \
  "$CONFIG_ROOT/compose.yaml" "$LIBEXEC/gateway-stack.sh"; do
  sudo test -r "$file" || fail PRODUCTION_RUNTIME_NOT_PREPARED
done
[[ $(sudo sed -n 's/^FEISHU_CONNECTION_ENABLED=//p' "$CONFIG_ROOT/gateway.env" | tail -n 1) == true ]] || fail PRODUCTION_FEISHU_NOT_ENABLED
[[ $(sudo sed -n 's/^TEST_INGRESS_ENABLED=//p' "$CONFIG_ROOT/gateway.env" | tail -n 1) == false ]] || fail PRODUCTION_TEST_INGRESS_ENABLED

if [[ $mode == --check ]]; then
  printf 'PASS stage5_%s_check\n' "$action"
  exit 0
fi

sudo -v
if [[ $action == rollback ]]; then
  sudo systemctl stop agent-gateway-compose.service || true
  sudo systemctl disable agent-gateway-compose.service || true
  sudo systemctl disable --now agent-gateway-health.timer agent-gateway-backup.timer >/dev/null 2>&1 || true
  sudo systemctl enable ai-agent.service
  sudo systemctl start ai-agent.service
  [[ $(systemctl is-active ai-agent.service) == active ]] || fail OLD_CONSUMER_RESTORE_FAILED
  [[ $(systemctl is-active agent-gateway-compose.service 2>/dev/null || true) != active ]] || fail NEW_CONSUMER_STILL_ACTIVE
  printf 'PASS stage5_rollback old_consumer=active new_consumer=inactive data_preserved=true\n'
  exit 0
fi

[[ $(systemctl is-active ai-agent.service) == active ]] || fail OLD_CONSUMER_NOT_ACTIVE
[[ $(systemctl is-active agent-gateway-compose.service 2>/dev/null || true) != active ]] || fail NEW_CONSUMER_ALREADY_ACTIVE
read -rp '确认维护窗口、无待处理任务并执行生产切换？输入 CUTOVER: ' confirmation
[[ $confirmation == CUTOVER ]] || fail CUTOVER_NOT_CONFIRMED

rollback_on_failure() {
  status=$?
  if (( status != 0 )); then
    sudo systemctl stop agent-gateway-compose.service || true
    sudo systemctl disable agent-gateway-compose.service || true
    sudo systemctl enable ai-agent.service || true
    sudo systemctl start ai-agent.service || true
    printf 'CUTOVER_FAILED rollback_attempted=true exit=%s\n' "$status" >&2
  fi
  exit "$status"
}
trap rollback_on_failure EXIT

if sudo test -r /etc/agent-gateway/stack-test.env; then
  (
    cd /tmp
    sudo -u aiagent env HOME=/home/aiagent XDG_RUNTIME_DIR=/run/user/1036 \
      DOCKER_HOST=unix:///run/user/1036/podman/podman.sock \
      /usr/bin/docker compose --env-file /etc/agent-gateway/stack-test.env \
      -f "$CONFIG_ROOT/compose.yaml" down --remove-orphans
  )
fi
sudo systemctl disable ai-agent.service
sudo systemctl enable agent-gateway-compose.service
sudo systemctl stop ai-agent.service
[[ $(systemctl is-active ai-agent.service 2>/dev/null || true) != active ]] || fail OLD_CONSUMER_STOP_FAILED
sudo systemctl start agent-gateway-compose.service
sudo systemctl enable --now agent-gateway-health.timer agent-gateway-backup.timer >/dev/null 2>&1 || true
for attempt in $(seq 1 60); do
  if curl --fail --silent --show-error "$HEALTH_URL/health/ready" >/dev/null; then
    break
  fi
  sleep 2
done
curl --fail --silent --show-error "$HEALTH_URL/health/ready" >/dev/null || fail NEW_GATEWAY_READY_TIMEOUT
[[ $(systemctl is-active agent-gateway-compose.service) == active ]] || fail NEW_GATEWAY_NOT_ACTIVE
[[ $(systemctl is-active ai-agent.service 2>/dev/null || true) != active ]] || fail CONSUMER_OVERLAP_DETECTED
trap - EXIT
printf 'PASS stage5_cutover old_consumer=inactive new_consumer=active\n'
printf 'NEXT real_feishu_smoke=/new,/projects,one Codex task,and /cancel or /retry\n'
