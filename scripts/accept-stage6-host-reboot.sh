#!/usr/bin/env bash
set -Eeuo pipefail

mode=${1:-}
phase=${2:-}
if [[ $mode != --check && $mode != --plan && $mode != --run ]]; then
  printf 'usage: %s --check|--plan|--run pre|post\n' "$0" >&2
  exit 2
fi
if [[ $phase != pre && $phase != post ]]; then
  printf 'usage: %s --check|--plan|--run pre|post\n' "$0" >&2
  exit 2
fi

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source "$ROOT/scripts/lib/platform.sh"
EXPECTED_OPERATOR=${EXPECTED_OPERATOR:-zhangxueyou}
HEALTH_URL=${HEALTH_URL:-http://127.0.0.1:18080}
CONFIG_ROOT=${CONFIG_ROOT:-/etc/agent-gateway}
BACKUP_ROOT=${BACKUP_ROOT:-/lv_home/ai-agent/backups}
AIAGENT_USER=${AIAGENT_USER:-aiagent}
AIAGENT_GROUP=${AIAGENT_GROUP:-$AIAGENT_USER}
AIAGENT_HOME=${AIAGENT_HOME:-/home/aiagent}
AIAGENT_RUNTIME_DIR=${AIAGENT_RUNTIME_DIR:-/run/user/$(id -u "$AIAGENT_USER" 2>/dev/null || printf '0')}
PODMAN_SOCKET=${PODMAN_SOCKET:-unix://$AIAGENT_RUNTIME_DIR/podman/podman.sock}
OLD_CONSUMER=${OLD_CONSUMER:-ai-agent.service}
NEW_CONSUMER=${NEW_CONSUMER:-agent-gateway-compose.service}
HEALTH_TIMER=${HEALTH_TIMER:-agent-gateway-health.timer}
BACKUP_TIMER=${BACKUP_TIMER:-agent-gateway-backup.timer}

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

unit_state() {
  systemctl is-enabled "$1" 2>/dev/null || true
}

active_state() {
  systemctl is-active "$1" 2>/dev/null || true
}

require_runtime() {
  [[ $(id -un) == "$EXPECTED_OPERATOR" ]] || fail MAINTAINER_IDENTITY_REQUIRED
  [[ $HEALTH_URL =~ ^http://127\.0\.0\.1:[0-9]+$ ]] || fail HEALTH_URL_NOT_LOOPBACK
  sudo test -r "$CONFIG_ROOT/operations.env" || fail STAGE6_REBOOT_RUNTIME_MISSING
  for path in \
    "$ROOT/deploy/systemd/agent-gateway-health.service" \
    "$ROOT/deploy/systemd/agent-gateway-health.timer" \
    "$ROOT/deploy/systemd/agent-gateway-backup.service" \
    "$ROOT/deploy/systemd/agent-gateway-backup.timer" \
    "$ROOT/deploy/logrotate/agent-gateway"; do
    [[ -r $path ]] || fail STAGE6_REBOOT_ASSET_MISSING
  done
  [[ $(active_state "$NEW_CONSUMER") == active ]] || fail NEW_CONSUMER_NOT_ACTIVE
  [[ $(active_state "$OLD_CONSUMER") != active ]] || fail CONSUMER_OVERLAP_DETECTED
  sudo test -e "/var/lib/systemd/linger/$AIAGENT_USER" || fail AIAGENT_LINGER_NOT_ENABLED
  [[ $(systemctl --global is-enabled podman.socket 2>/dev/null || true) == enabled ]] || fail PODMAN_SOCKET_NOT_ENABLED
  sudo test -S "${PODMAN_SOCKET#unix://}" || fail PODMAN_SOCKET_NOT_LISTENING
  curl --fail --silent --show-error "$HEALTH_URL/health/ready" >/dev/null || fail NEW_GATEWAY_NOT_READY
}

metrics_summary() {
  curl --fail --silent --show-error "$HEALTH_URL/metrics" | node -e '
let body = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", chunk => { body += chunk; });
process.stdin.on("end", () => {
  const metrics = JSON.parse(body);
  const jobs = metrics.jobs ?? {};
  const runtime = metrics.runtime ?? {};
  process.stdout.write([
    `queued=${jobs.queued ?? "unknown"}`,
    `active=${jobs.active ?? "unknown"}`,
    `uncertain=${jobs.uncertain ?? "unknown"}`,
    `activeProcesses=${runtime.activeProcessCount ?? "unknown"}`,
  ].join(" "));
});
'
}

active_job_count() {
  curl --fail --silent --show-error "$HEALTH_URL/metrics" | node -e '
let body = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", chunk => { body += chunk; });
process.stdin.on("end", () => process.stdout.write(String(JSON.parse(body).jobs?.active ?? -1)));
'
}

outbox_summary() {
  (
    cd /tmp
    sudo -u "$AIAGENT_USER" env \
      HOME="$AIAGENT_HOME" XDG_RUNTIME_DIR="$AIAGENT_RUNTIME_DIR" \
      DOCKER_HOST="$PODMAN_SOCKET" \
      /usr/bin/docker compose --env-file "$CONFIG_ROOT/stack.env" \
      -f "$CONFIG_ROOT/compose.yaml" exec -T postgres sh -c \
      'exec psql --tuples-only --no-align --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --command="SELECT status || '\''='\'' || count(*) FROM outbox GROUP BY status ORDER BY status"'
  ) | paste -sd, -
}

if [[ $mode == --plan ]]; then
  if [[ $phase == pre ]]; then
    cat <<EOF
phase=pre
target=production host reboot preparation
impact=install health/backup systemd units and logrotate; disable old consumer at boot; enable new Gateway and timers at boot; create and verify one production backup
service_restart=none
acceptance=active jobs zero; new Gateway active and ready; old consumer inactive and disabled; new Gateway enabled; aiagent linger and Podman socket enabled; timers enabled; latest backup SHA256SUMS valid
reboot_command=sudo systemctl reboot
rollback_before_reboot=bash scripts/cutover-stage5-production.sh --run rollback
rollback_after_failed_reboot=stop new Gateway, run production rollback, preserve new PostgreSQL and ScholarAIO data
EOF
  else
    cat <<EOF
phase=post
target=production recovery after host reboot
impact=read-only validation
acceptance=new Gateway active/enabled; old consumer inactive/disabled; aiagent linger and Podman socket restored; health and backup timers active/enabled; readiness and database revision healthy; queue/process/outbox metrics readable; real Feishu reply succeeds
failure_action=bash scripts/cutover-stage5-production.sh --run rollback
EOF
  fi
  exit 0
fi

require_runtime

if [[ $phase == post ]]; then
  [[ $(unit_state "$NEW_CONSUMER") == enabled ]] || fail NEW_CONSUMER_NOT_ENABLED
  [[ $(unit_state "$OLD_CONSUMER") == disabled ]] || fail OLD_CONSUMER_NOT_DISABLED
  [[ $(unit_state "$HEALTH_TIMER") == enabled ]] || fail HEALTH_TIMER_NOT_ENABLED
  [[ $(unit_state "$BACKUP_TIMER") == enabled ]] || fail BACKUP_TIMER_NOT_ENABLED
  [[ $(active_state "$HEALTH_TIMER") == active ]] || fail HEALTH_TIMER_NOT_ACTIVE
  [[ $(active_state "$BACKUP_TIMER") == active ]] || fail BACKUP_TIMER_NOT_ACTIVE
  version=$(curl --fail --silent --show-error "$HEALTH_URL/version")
  summary=$(metrics_summary)
  outbox=$(outbox_summary)
  printf 'PASS stage6_reboot_post version=%s metrics="%s" outbox="%s"\n' "$version" "$summary" "$outbox"
  printf '%s\n' 'NEXT real_feishu_smoke=/status and one read-only Codex task with final reply'
  exit 0
fi

summary=$(metrics_summary)
active_jobs=$(active_job_count)
[[ $active_jobs == 0 ]] || fail ACTIVE_JOBS_MUST_BE_ZERO
outbox=$(outbox_summary)
if [[ $mode == --check ]]; then
  printf 'PASS stage6_reboot_pre_check old_enabled=%s new_enabled=%s metrics="%s" outbox="%s"\n' \
    "$(unit_state "$OLD_CONSUMER")" "$(unit_state "$NEW_CONSUMER")" "$summary" "$outbox"
  exit 0
fi

read -rp '确认已安排维护窗口并准备宿主重启？输入 REBOOT_PREPARE: ' confirmation
[[ $confirmation == REBOOT_PREPARE ]] || fail REBOOT_PREPARATION_NOT_CONFIRMED

sudo -v
timestamp=$(platform_compact_timestamp)
unit_backup=$BACKUP_ROOT/stage6-reboot-units-$timestamp
sudo install -d -o root -g "$AIAGENT_GROUP" -m 0750 "$unit_backup"
targets=(
  /etc/systemd/system/agent-gateway-health.service
  /etc/systemd/system/agent-gateway-health.timer
  /etc/systemd/system/agent-gateway-backup.service
  /etc/systemd/system/agent-gateway-backup.timer
  /etc/logrotate.d/agent-gateway
)
sources=(
  "$ROOT/deploy/systemd/agent-gateway-health.service"
  "$ROOT/deploy/systemd/agent-gateway-health.timer"
  "$ROOT/deploy/systemd/agent-gateway-backup.service"
  "$ROOT/deploy/systemd/agent-gateway-backup.timer"
  "$ROOT/deploy/logrotate/agent-gateway"
)
old_enabled=$(unit_state "$OLD_CONSUMER")
new_enabled=$(unit_state "$NEW_CONSUMER")

rollback_preparation() {
  status=$?
  if (( status == 0 )); then
    return
  fi
  sudo systemctl disable --now "$HEALTH_TIMER" "$BACKUP_TIMER" >/dev/null 2>&1 || true
  if [[ $old_enabled == enabled ]]; then sudo systemctl enable "$OLD_CONSUMER" >/dev/null 2>&1 || true; else sudo systemctl disable "$OLD_CONSUMER" >/dev/null 2>&1 || true; fi
  if [[ $new_enabled == enabled ]]; then sudo systemctl enable "$NEW_CONSUMER" >/dev/null 2>&1 || true; else sudo systemctl disable "$NEW_CONSUMER" >/dev/null 2>&1 || true; fi
  for index in "${!targets[@]}"; do
    target=${targets[$index]}
    saved=$unit_backup/$index
    if sudo test -e "$saved"; then sudo cp -a "$saved" "$target"; else sudo rm -f "$target"; fi
  done
  sudo systemctl daemon-reload || true
  printf 'STAGE6_REBOOT_PREP_FAILED rollback_attempted=true exit=%s\n' "$status" >&2
  exit "$status"
}
trap rollback_preparation EXIT

for index in "${!targets[@]}"; do
  if sudo test -e "${targets[$index]}"; then
    sudo cp -a "${targets[$index]}" "$unit_backup/$index"
  fi
  sudo install -o root -g root -m 0644 "${sources[$index]}" "${targets[$index]}"
done
sudo systemctl daemon-reload
sudo systemctl disable "$OLD_CONSUMER"
sudo systemctl enable "$NEW_CONSUMER"
sudo systemctl enable --now "$HEALTH_TIMER" "$BACKUP_TIMER"
sudo systemctl start agent-gateway-backup.service
[[ $(systemctl show agent-gateway-backup.service -p Result --value) == success ]] || fail PRODUCTION_BACKUP_FAILED
latest_backup=$(sudo find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -name 'gateway-*' -print | sed 's#.*/##' | sort | tail -n 1)
[[ -n $latest_backup ]] || fail PRODUCTION_BACKUP_NOT_FOUND
sudo -u "$AIAGENT_USER" /bin/bash -c 'source "$1"; platform_sha256_manifest_check "$2/SHA256SUMS" "$2"' \
  -- "$ROOT/scripts/lib/platform.sh" "$BACKUP_ROOT/$latest_backup" || fail PRODUCTION_BACKUP_MANIFEST_INVALID
[[ $(unit_state "$NEW_CONSUMER") == enabled ]] || fail NEW_CONSUMER_NOT_ENABLED
[[ $(unit_state "$OLD_CONSUMER") == disabled ]] || fail OLD_CONSUMER_NOT_DISABLED
[[ $(active_state "$NEW_CONSUMER") == active ]] || fail NEW_CONSUMER_NOT_ACTIVE
[[ $(active_state "$OLD_CONSUMER") != active ]] || fail CONSUMER_OVERLAP_DETECTED
curl --fail --silent --show-error "$HEALTH_URL/health/ready" >/dev/null || fail NEW_GATEWAY_NOT_READY
trap - EXIT
printf 'PASS stage6_reboot_prepared backup=%s unit_backup=%s metrics="%s" outbox="%s"\n' \
  "$latest_backup" "$unit_backup" "$summary" "$outbox"
printf '%s\n' 'NEXT sudo systemctl reboot'
