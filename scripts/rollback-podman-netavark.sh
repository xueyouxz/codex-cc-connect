#!/usr/bin/env bash
set -Eeuo pipefail

mode=${1:-}
backup_dir=${2:-}
case $mode in
  --check) ;;
  --plan|--run)
    [[ -n $backup_dir ]] || { printf 'usage: %s --check|--plan BACKUP_DIR|--run BACKUP_DIR\n' "$0" >&2; exit 2; }
    ;;
  *) printf 'usage: %s --check|--plan BACKUP_DIR|--run BACKUP_DIR\n' "$0" >&2; exit 2 ;;
esac

EXPECTED_OPERATOR=zhangxueyou
AIAGENT_HOME=/home/aiagent
SOURCE_KEYRING=/usr/share/keyrings/agent-gateway-libcontainers.gpg
SOURCE_LIST=/etc/apt/sources.list.d/agent-gateway-libcontainers.list
SOURCE_PIN=/etc/apt/preferences.d/agent-gateway-libcontainers

fail() { printf '%s\n' "$1" >&2; exit 1; }

run_as_aiagent() {
  local script_file status
  script_file=$(mktemp /tmp/rollback-podman-netavark.XXXXXX)
  chmod 0644 "$script_file"
  cat >"$script_file"
  if (cd /tmp && sudo -n -u aiagent /bin/bash -c \
    'export HOME=/home/aiagent XDG_RUNTIME_DIR=/run/user/1036 DOCKER_HOST=unix:///run/user/1036/podman/podman.sock; exec /bin/bash "$1"' \
    bash "$script_file"); then status=0; else status=$?; fi
  rm -f "$script_file"
  return "$status"
}

[[ $(id -un) == "$EXPECTED_OPERATOR" ]] || fail PODMAN_NETAVARK_ROLLBACK_OPERATOR_MISMATCH
if [[ $mode == --check ]]; then
  printf 'PASS podman_netavark_rollback_check operator=%s\n' "$EXPECTED_OPERATOR"
  exit 0
fi
[[ $backup_dir == /lv_home/ai-agent/backups/podman-netavark-* ]] || fail PODMAN_NETAVARK_ROLLBACK_BACKUP_SCOPE_INVALID

cat <<PLAN
operator=$EXPECTED_OPERATOR
backup_dir=$backup_dir
test_stack_action=remove_netavark_validation_and_stage2_test
aiagent_config_action=restore_backup
package_action=downgrade_saved_podman_conmon_crun
production_consumer_action=none
production_feishu_action=none
host_reboot_action=none
PLAN
[[ $mode == --plan ]] && exit 0

sudo -v
sudo test -d "$backup_dir" || fail PODMAN_NETAVARK_ROLLBACK_BACKUP_UNAVAILABLE
sudo test -f "$backup_dir/packages-before.tsv" || fail PODMAN_NETAVARK_ROLLBACK_PACKAGE_RECORD_UNAVAILABLE
sudo test "$(sudo systemctl is-active ai-agent.service)" = active || fail PODMAN_NETAVARK_PRODUCTION_CONSUMER_NOT_ACTIVE
production_main_pid=$(sudo systemctl show ai-agent.service -p MainPID --value)
production_restarts=$(sudo systemctl show ai-agent.service -p NRestarts --value)

run_as_aiagent <<'AIAGENT_STOP'
set -Eeuo pipefail
for project in codex-cc-connect-netavark codex-cc-connect-test; do
  ids=$(podman ps -aq --filter "label=com.docker.compose.project=$project")
  if [[ -n $ids ]]; then podman rm -f $ids; fi
done
for network in \
  codex-cc-connect-netavark_control codex-cc-connect-netavark_egress \
  codex-cc-connect-test_control codex-cc-connect-test_egress; do
  if podman network exists "$network"; then podman network rm "$network"; fi
done
AIAGENT_STOP

sudo rm -f "$SOURCE_LIST" "$SOURCE_PIN" "$SOURCE_KEYRING"
sudo apt-get update
mapfile -t saved_debs < <(sudo find "$backup_dir" -maxdepth 1 -type f \( -name 'podman_*.deb' -o -name 'conmon_*.deb' -o -name 'crun_*.deb' \) -print)
[[ ${#saved_debs[@]} -eq 3 ]] || fail PODMAN_NETAVARK_ROLLBACK_PACKAGES_INCOMPLETE
sudo apt-get install -y --allow-downgrades "${saved_debs[@]}"

sudo rm -rf "$AIAGENT_HOME/.config/containers"
if sudo test -d "$backup_dir/aiagent-containers-config.before"; then
  sudo cp -a "$backup_dir/aiagent-containers-config.before" "$AIAGENT_HOME/.config/containers"
fi
sudo chown -R aiagent:aiagent "$AIAGENT_HOME/.config/containers" 2>/dev/null || true

run_as_aiagent <<'AIAGENT_START'
set -Eeuo pipefail
podman system migrate
systemctl --user daemon-reload
systemctl --user restart podman.socket
podman --version | grep -Eq 'podman version 3\.4\.'
test "$(podman info --format '{{.Host.NetworkBackend}}')" = cni
AIAGENT_START

sudo test "$(sudo systemctl is-active ai-agent.service)" = active || fail PODMAN_NETAVARK_PRODUCTION_CONSUMER_STOPPED
[[ $(sudo systemctl show ai-agent.service -p MainPID --value) == "$production_main_pid" ]] || fail PODMAN_NETAVARK_PRODUCTION_CONSUMER_PID_CHANGED
[[ $(sudo systemctl show ai-agent.service -p NRestarts --value) == "$production_restarts" ]] || fail PODMAN_NETAVARK_PRODUCTION_CONSUMER_RESTARTED
printf '%s\n' 'PASS podman_netavark_rollback'
