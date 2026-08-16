#!/usr/bin/env bash
set -Eeuo pipefail

REPO=/home/zhangxueyou/codex-cc-connect
STACK_ENV=/etc/agent-gateway/stack-test.env
GATEWAY_ENV=/etc/agent-gateway/gateway-test.env

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

[[ $(id -un) == zhangxueyou ]] || fail MAINTAINER_IDENTITY_REQUIRED
cd "$REPO"
sudo -v

[[ $(systemctl is-active ai-agent.service) == active ]] || fail PRODUCTION_CONSUMER_NOT_ACTIVE
[[ $(systemctl is-enabled ai-agent.service) == enabled ]] || fail PRODUCTION_CONSUMER_NOT_ENABLED
production_restarts_before=$(systemctl show ai-agent.service -p NRestarts --value)
sudo grep -Eq '^COMPOSE_PROJECT_NAME=codex-cc-connect-test$' "$STACK_ENV" || fail COMPOSE_PROJECT_MISMATCH
sudo grep -Eq '^POSTGRES_DATA_ROOT=/lv_home/ai-agent/postgres-test$' "$STACK_ENV" || fail POSTGRES_TEST_ROOT_MISMATCH
sudo grep -Eq '^MAX_CONCURRENT_CODEX_PROCESSES=2$' "$STACK_ENV" || fail CODEX_PROCESS_LIMIT_NOT_APPROVED
sudo grep -Eq '^FEISHU_CONNECTION_ENABLED=false$' "$GATEWAY_ENV" || fail TEST_FEISHU_CONNECTION_ENABLED

printf '%s\n' 'stage=restart_recovery_acceptance_resume'
bash scripts/accept-stage3.sh --run

[[ $(systemctl is-active ai-agent.service) == active ]] || fail PRODUCTION_CONSUMER_CHANGED
[[ $(systemctl is-enabled ai-agent.service) == enabled ]] || fail PRODUCTION_CONSUMER_ENABLEMENT_CHANGED
[[ $(systemctl show ai-agent.service -p NRestarts --value) == "$production_restarts_before" ]] || fail PRODUCTION_CONSUMER_RESTARTED
sudo grep -Eq '^MAX_CONCURRENT_CODEX_PROCESSES=2$' "$STACK_ENV" || fail CODEX_PROCESS_LIMIT_NOT_RESTORED
sudo grep -Eq '^MAX_QUEUED_JOBS=20$' "$STACK_ENV" || fail QUEUE_LIMIT_NOT_RESTORED
sudo grep -Eq '^TEST_DELIVERY_RETRY_SECONDS=5$' "$GATEWAY_ENV" || fail DELIVERY_RETRY_NOT_RESTORED
curl --fail --silent --show-error http://127.0.0.1:18080/health/ready >/dev/null

printf '%s\n' 'PASS stage4_7_no_reboot_acceptance'
printf '%s\n' 'PASS stage5_3_preproduction_acceptance'
