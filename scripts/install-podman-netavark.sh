#!/usr/bin/env bash
set -Eeuo pipefail

mode=${1:-}
case $mode in
  --check|--plan|--run) ;;
  *) printf 'usage: %s --check|--plan|--run\n' "$0" >&2; exit 2 ;;
esac

EXPECTED_OPERATOR=zhangxueyou
AIAGENT_HOME=/home/aiagent
AIAGENT_UID=1036
STACK_ENV=/etc/agent-gateway/stack-test.env
COMPOSE_FILE=/etc/agent-gateway/compose.yaml
BACKUP_ROOT=/lv_home/ai-agent/backups
SOURCE_URL=https://download.opensuse.org/repositories/devel:/kubic:/libcontainers:/unstable/xUbuntu_22.04
SOURCE_KEYRING=/usr/share/keyrings/agent-gateway-libcontainers.gpg
SOURCE_LIST=/etc/apt/sources.list.d/agent-gateway-libcontainers.list
SOURCE_PIN=/etc/apt/preferences.d/agent-gateway-libcontainers
SOURCE_FINGERPRINT=2472D6D0D2F66AF87ABA8DA34D64390375060AA4
CONTAINERS_CONFIG=$AIAGENT_HOME/.config/containers/containers.conf
NETAVARK_BIN=/usr/libexec/podman/netavark
AARDVARK_BIN=/usr/libexec/podman/aardvark-dns
PODMAN_VERSION=4:4.6.2-0ubuntu22.04+obs81.12
NETAVARK_VERSION=1.3.0-0ubuntu22.04+obs22.9
AARDVARK_VERSION=1.6.0-0ubuntu22.04+obs34.25
CONMON_VERSION=2:2.1.13-0ubuntu22.04+obs21.222
CRUN_VERSION=101:1.14.4-0ubuntu22.04+obs70.24
CONTAINERS_COMMON_VERSION=4:1-0ubuntu22.04+obs20.190

fail() { printf '%s\n' "$1" >&2; exit 1; }

run_as_aiagent() {
  local script_file status
  script_file=$(mktemp /tmp/install-podman-netavark.XXXXXX)
  chmod 0644 "$script_file"
  cat >"$script_file"
  if (cd /tmp && sudo -n -u aiagent /bin/bash -c \
    'export HOME=/home/aiagent XDG_RUNTIME_DIR=/run/user/1036 DOCKER_HOST=unix:///run/user/1036/podman/podman.sock; exec /bin/bash "$1"' \
    bash "$script_file"); then
    status=0
  else
    status=$?
  fi
  rm -f "$script_file"
  return "$status"
}

[[ $(id -un) == "$EXPECTED_OPERATOR" ]] || fail PODMAN_NETAVARK_OPERATOR_MISMATCH
. /etc/os-release
[[ ${ID:-} == ubuntu && ${VERSION_CODENAME:-} == jammy ]] || fail PODMAN_NETAVARK_OS_MISMATCH
[[ $(dpkg --print-architecture) == amd64 ]] || fail PODMAN_NETAVARK_ARCH_MISMATCH
command -v apt-get >/dev/null || fail PODMAN_NETAVARK_APT_UNAVAILABLE
command -v gpg >/dev/null || fail PODMAN_NETAVARK_GPG_UNAVAILABLE
command -v curl >/dev/null || fail PODMAN_NETAVARK_CURL_UNAVAILABLE

if [[ $mode == --check ]]; then
  printf 'PASS podman_netavark_install_check operator=%s os=jammy arch=amd64\n' "$EXPECTED_OPERATOR"
  exit 0
fi

cat <<PLAN
operator=$EXPECTED_OPERATOR
source=$SOURCE_URL
source_label=OBS_devel_kubic_libcontainers_unstable
source_key_fingerprint=$SOURCE_FINGERPRINT
podman_version=$PODMAN_VERSION
netavark_version=$NETAVARK_VERSION
aardvark_version=$AARDVARK_VERSION
network_backend=netavark
test_stack_action=stop_before_upgrade
production_consumer_action=none
production_feishu_action=none
host_reboot_action=none
backup_root=$BACKUP_ROOT
rollback=restore_aiagent_config_and_downgrade_saved_packages
PLAN
[[ $mode == --plan ]] && exit 0

sudo -v
sudo test -f "$STACK_ENV" || fail PODMAN_NETAVARK_STACK_ENV_UNAVAILABLE
sudo test -f "$COMPOSE_FILE" || fail PODMAN_NETAVARK_COMPOSE_FILE_UNAVAILABLE
sudo test "$(sudo systemctl is-active ai-agent.service)" = active || fail PODMAN_NETAVARK_PRODUCTION_CONSUMER_NOT_ACTIVE

production_main_pid=$(sudo systemctl show ai-agent.service -p MainPID --value)
production_restarts=$(sudo systemctl show ai-agent.service -p NRestarts --value)
timestamp=$(date +%Y%m%dT%H%M%S)
backup_dir=$BACKUP_ROOT/podman-netavark-$timestamp
sudo install -d -o root -g aiagent -m 0750 "$backup_dir"

package_record=$(mktemp)
dpkg-query -W -f='${Package}\t${Version}\t${Status}\n' \
  podman conmon crun containernetworking-plugins golang-github-containernetworking-plugin-dnsname \
  >"$package_record"
sudo install -o root -g aiagent -m 0640 "$package_record" "$backup_dir/packages-before.tsv"
rm -f "$package_record"
sudo cp -a /etc/apt/sources.list "$backup_dir/sources.list.before"
sudo cp -a /etc/apt/sources.list.d "$backup_dir/sources.list.d.before"
sudo cp -a /etc/apt/preferences.d "$backup_dir/preferences.d.before"
if sudo test -e "$AIAGENT_HOME/.config/containers"; then
  sudo cp -a "$AIAGENT_HOME/.config/containers" "$backup_dir/aiagent-containers-config.before"
fi
if sudo test -e "$AIAGENT_HOME/.local/share/containers/storage/libpod"; then
  sudo cp -a "$AIAGENT_HOME/.local/share/containers/storage/libpod" "$backup_dir/aiagent-libpod-state.before"
fi

old_podman_version=$(dpkg-query -W -f='${Version}' podman)
old_conmon_version=$(dpkg-query -W -f='${Version}' conmon)
old_crun_version=$(dpkg-query -W -f='${Version}' crun)
download_dir=$(mktemp -d)
(
  cd "$download_dir"
  apt-get download "podman=$old_podman_version" "conmon=$old_conmon_version" "crun=$old_crun_version"
  sudo install -o root -g aiagent -m 0640 ./*.deb "$backup_dir/"
)
rm -rf "$download_dir"

run_as_aiagent <<'AIAGENT_STOP'
set -Eeuo pipefail
STACK_ENV=/etc/agent-gateway/stack-test.env
COMPOSE_FILE=/etc/agent-gateway/compose.yaml
OVERRIDE=/lv_home/ai-agent/build/stage2-podman34.override.yaml
test "$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$STACK_ENV" | head -n 1)" = codex-cc-connect-test
test "$(sed -n 's/^POSTGRES_DATA_ROOT=//p' "$STACK_ENV" | head -n 1)" = /lv_home/ai-agent/postgres-test
/usr/bin/docker compose --env-file "$STACK_ENV" -f "$COMPOSE_FILE" -f "$OVERRIDE" down --remove-orphans
AIAGENT_STOP

key_file=$(mktemp)
trap 'rm -f "$key_file"' EXIT
curl --fail --silent --show-error --location "$SOURCE_URL/Release.key" -o "$key_file"
actual_fingerprint=$(gpg --show-keys --with-colons "$key_file" 2>/dev/null | awk -F: '$1=="fpr"{print $10; exit}')
[[ $actual_fingerprint == "$SOURCE_FINGERPRINT" ]] || fail PODMAN_NETAVARK_SOURCE_KEY_MISMATCH
gpg --dearmor <"$key_file" | sudo tee "$SOURCE_KEYRING" >/dev/null
sudo chown root:root "$SOURCE_KEYRING"
sudo chmod 0644 "$SOURCE_KEYRING"
printf 'deb [signed-by=%s] %s/ /\n' "$SOURCE_KEYRING" "$SOURCE_URL" | sudo tee "$SOURCE_LIST" >/dev/null
sudo tee "$SOURCE_PIN" >/dev/null <<'PIN'
Package: podman podman-gvproxy netavark aardvark-dns conmon crun containers-common
Pin: origin download.opensuse.org
Pin-Priority: 600

Package: *
Pin: origin download.opensuse.org
Pin-Priority: 100
PIN
sudo chmod 0644 "$SOURCE_LIST" "$SOURCE_PIN"

sudo apt-get update
sudo apt-get install -y --no-install-recommends \
  "podman=$PODMAN_VERSION" "podman-gvproxy=$PODMAN_VERSION" \
  "netavark=$NETAVARK_VERSION" "aardvark-dns=$AARDVARK_VERSION" \
  "conmon=$CONMON_VERSION" "crun=$CRUN_VERSION" \
  "containers-common=$CONTAINERS_COMMON_VERSION"

sudo install -d -o aiagent -g aiagent -m 0750 "$AIAGENT_HOME/.config/containers"
config_editor=$(mktemp)
chmod 0644 "$config_editor"
cat >"$config_editor" <<'PY'
from pathlib import Path
import re
import sys

path = Path(sys.argv[1])
text = path.read_text(encoding="utf-8") if path.exists() else ""
key_pattern = re.compile(r"(?m)^(\s*network_backend\s*=\s*)[^#\n]+")
matches = list(key_pattern.finditer(text))
if len(matches) > 1:
    raise SystemExit("multiple network_backend entries")
if matches:
    text = key_pattern.sub(r'\1"netavark"', text, count=1)
else:
    section_pattern = re.compile(r"(?m)^\[network\]\s*$")
    sections = list(section_pattern.finditer(text))
    if len(sections) > 1:
        raise SystemExit("multiple network sections")
    if sections:
        end = sections[0].end()
        text = text[:end] + '\nnetwork_backend = "netavark"' + text[end:]
    else:
        text = text.rstrip() + ('\n\n' if text.strip() else '') + '[network]\nnetwork_backend = "netavark"\n'
path.write_text(text, encoding="utf-8")
PY
sudo -u aiagent python3 "$config_editor" "$CONTAINERS_CONFIG"
rm -f "$config_editor"
sudo chown aiagent:aiagent "$CONTAINERS_CONFIG"
sudo chmod 0640 "$CONTAINERS_CONFIG"

run_as_aiagent <<'AIAGENT_START'
set -Eeuo pipefail
podman system migrate
systemctl --user daemon-reload
systemctl --user restart podman.socket
podman --version
test "$(podman info --format '{{.Host.NetworkBackend}}')" = netavark
test -x /usr/libexec/podman/netavark
test -x /usr/libexec/podman/aardvark-dns
/usr/libexec/podman/netavark --version >/dev/null
/usr/libexec/podman/aardvark-dns --version >/dev/null 2>&1
AIAGENT_START

sudo test "$(sudo systemctl is-active ai-agent.service)" = active || fail PODMAN_NETAVARK_PRODUCTION_CONSUMER_STOPPED
[[ $(sudo systemctl show ai-agent.service -p MainPID --value) == "$production_main_pid" ]] || fail PODMAN_NETAVARK_PRODUCTION_CONSUMER_PID_CHANGED
[[ $(sudo systemctl show ai-agent.service -p NRestarts --value) == "$production_restarts" ]] || fail PODMAN_NETAVARK_PRODUCTION_CONSUMER_RESTARTED

printf 'backup_dir=%s\n' "$backup_dir"
printf 'production_main_pid_unchanged=%s\n' "$production_main_pid"
printf 'production_restarts_unchanged=%s\n' "$production_restarts"
printf '%s\n' 'PASS podman_netavark_install'
