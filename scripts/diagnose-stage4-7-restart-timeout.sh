#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

[[ $(id -un) == zhangxueyou ]] || { printf '%s\n' 'MAINTAINER_IDENTITY_REQUIRED' >&2; exit 2; }
cd /tmp
sudo -v
runner=$(mktemp /tmp/stage4-restart-diagnostic.XXXXXX)
cat >"$runner" <<'INNER'
#!/usr/bin/env bash
set -Eeuo pipefail
export HOME=/home/aiagent
export XDG_RUNTIME_DIR=/run/user/1036
export DOCKER_HOST=unix:///run/user/1036/podman/podman.sock
compose=(/usr/bin/docker compose --env-file /etc/agent-gateway/stack-test.env -f /etc/agent-gateway/compose.yaml -f /lv_home/ai-agent/build/stage2-podman34.override.yaml)
printf '%s\n' 'stage=compose_ps'
"${compose[@]}" ps -a
printf '%s\n' 'stage=gateway_inspect'
container_id=$("${compose[@]}" ps -aq agent-gateway | head -n1)
if [[ -n $container_id ]]; then
  podman inspect "$container_id" | jq '.[0] | {State:{Status:.State.Status,ExitCode:.State.ExitCode,Error:.State.Error,OOMKilled:.State.OOMKilled,StartedAt:.State.StartedAt,FinishedAt:.State.FinishedAt,Health:.State.Health.Status},RestartCount:.RestartCount}'
  printf '%s\n' 'stage=gateway_processes'
  podman top "$container_id" pid,ppid,comm,args
fi
printf '%s\n' 'stage=job_aggregates'
"${compose[@]}" exec -T postgres sh -c 'psql --tuples-only --no-align --field-separator="|" --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --command="SELECT status, COALESCE(error_code, '\''NONE'\''), count(*) FROM jobs GROUP BY status, error_code ORDER BY status, error_code"'
printf '%s\n' 'stage=recent_job_states'
"${compose[@]}" exec -T postgres sh -c 'psql --tuples-only --no-align --field-separator="|" --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --command="SELECT status, COALESCE(error_code, '\''NONE'\''), round(extract(epoch from (now() - created_at)))::bigint AS age_seconds, CASE WHEN started_at IS NULL THEN -1 ELSE round(extract(epoch from (now() - started_at)))::bigint END AS run_age_seconds FROM jobs ORDER BY created_at DESC LIMIT 20"'
printf '%s\n' 'stage=conversation_process_aggregates'
"${compose[@]}" exec -T postgres sh -c 'psql --tuples-only --no-align --field-separator="|" --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --command="SELECT process_state, count(*) FROM conversations GROUP BY process_state ORDER BY process_state"'
printf '%s\n' 'stage=gateway_logs'
"${compose[@]}" logs --no-color --tail 300 agent-gateway 2>&1
INNER
sudo chown aiagent:aiagent "$runner"
sudo chmod 0700 "$runner"
sudo -u aiagent /bin/bash "$runner" | sed -E \
  -e 's/stage2-accept-[A-Za-z0-9_-]+/<test-id>/g' \
  -e 's/STAGE2_[A-Z0-9_]+/<test-marker>/g' \
  -e 's/((API_KEY|TOKEN|SECRET|PASSWORD|AUTHORIZATION)[A-Za-z0-9_]*)=[^[:space:]]+/\1=<redacted>/Ig' \
  -e 's/(Bearer )[A-Za-z0-9._~+\/-]+/\1<redacted>/Ig'
sudo rm -f "$runner"
printf '%s\n' 'stage=metrics'
curl --fail --silent --show-error http://127.0.0.1:18080/metrics | jq '{jobs:.jobs,runtime:.runtime,upstream:.upstream}'
printf '%s\n' 'stage=config_limits'
sudo sed -n -E '/^(MAX_CONCURRENT_CODEX_PROCESSES|MAX_QUEUED_JOBS)=/p' /etc/agent-gateway/stack-test.env
sudo sed -n -E '/^(TEST_DELIVERY_RETRY_SECONDS|FEISHU_CONNECTION_ENABLED)=/p' /etc/agent-gateway/gateway-test.env
printf '%s\n' 'stage=production_consumer'
systemctl is-active ai-agent.service
systemctl is-enabled ai-agent.service
systemctl show ai-agent.service -p NRestarts
printf '%s\n' 'PASS stage4_7_restart_timeout_diagnostic'
