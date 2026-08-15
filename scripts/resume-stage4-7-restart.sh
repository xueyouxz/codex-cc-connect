#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

REPO=/home/zhangxueyou/codex-cc-connect
STACK_ENV=/etc/agent-gateway/stack-test.env
GATEWAY_ENV=/etc/agent-gateway/gateway-test.env

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

stack_value() {
  local key=$1
  sudo sed -n "s/^${key}=//p" "$STACK_ENV" | tail -n 1
}

[[ $(id -un) == zhangxueyou ]] || fail MAINTAINER_IDENTITY_REQUIRED
cd "$REPO"
sudo -v
[[ $(systemctl is-active ai-agent.service) == active ]] || fail PRODUCTION_CONSUMER_NOT_ACTIVE
[[ $(systemctl is-enabled ai-agent.service) == enabled ]] || fail PRODUCTION_CONSUMER_NOT_ENABLED
production_restarts_before=$(systemctl show ai-agent.service -p NRestarts --value)
[[ $(stack_value COMPOSE_PROJECT_NAME) == codex-cc-connect-test ]] || fail COMPOSE_PROJECT_MISMATCH
[[ $(stack_value POSTGRES_DATA_ROOT) == /lv_home/ai-agent/postgres-test ]] || fail POSTGRES_TEST_ROOT_MISMATCH
[[ $(stack_value GATEWAY_HEALTH_PORT) == 18080 ]] || fail TEST_GATEWAY_PORT_MISMATCH
[[ $(sudo sed -n 's/^FEISHU_CONNECTION_ENABLED=//p' "$GATEWAY_ENV" | tail -n 1) == false ]] || fail TEST_FEISHU_CONNECTION_ENABLED

printf '%s\n' 'stage=restart_recovery_acceptance'
./scripts/accept-stage3.sh --run

[[ $(systemctl is-active ai-agent.service) == active ]] || fail PRODUCTION_CONSUMER_CHANGED
[[ $(systemctl is-enabled ai-agent.service) == enabled ]] || fail PRODUCTION_CONSUMER_ENABLEMENT_CHANGED
[[ $(systemctl show ai-agent.service -p NRestarts --value) == "$production_restarts_before" ]] || fail PRODUCTION_CONSUMER_RESTARTED
[[ $(stack_value MAX_CONCURRENT_CODEX_PROCESSES) == 2 ]] || fail CODEX_PROCESS_LIMIT_NOT_RESTORED
[[ $(stack_value MAX_QUEUED_JOBS) == 20 ]] || fail QUEUE_LIMIT_NOT_RESTORED
curl --fail --silent --show-error http://127.0.0.1:18080/health/ready >/dev/null
printf '%s\n' 'PASS stage4_7_no_reboot_acceptance'
