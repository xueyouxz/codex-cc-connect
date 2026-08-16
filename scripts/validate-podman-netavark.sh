#!/usr/bin/env bash
set -Eeuo pipefail

mode=${1:-}
case $mode in
  --check|--plan|--run) ;;
  *) printf 'usage: %s --check|--plan|--run\n' "$0" >&2; exit 2 ;;
esac

EXPECTED_OPERATOR=zhangxueyou
PROJECT=codex-cc-connect-netavark
SOURCE_STACK_ENV=/etc/agent-gateway/stack-test.env
COMPOSE_FILE=/etc/agent-gateway/compose.yaml
TEST_ROOT=/lv_home/ai-agent/netavark-validation
POSTGRES_ROOT=$TEST_ROOT/postgres
STACK_ENV=$TEST_ROOT/stack.env
GATEWAY_ENV=$TEST_ROOT/gateway.env
HEALTH_PORT=18082

fail() { printf '%s\n' "$1" >&2; exit 1; }

run_as_aiagent() {
  local script_file status
  script_file=$(mktemp /tmp/validate-podman-netavark.XXXXXX)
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

[[ $(id -un) == "$EXPECTED_OPERATOR" ]] || fail PODMAN_NETAVARK_VALIDATION_OPERATOR_MISMATCH
[[ -f deploy/compose.example.yaml ]] || fail PODMAN_NETAVARK_REPOSITORY_ROOT_REQUIRED

if [[ $mode == --check ]]; then
  bash -n scripts/install-podman-netavark.sh
  printf 'PASS podman_netavark_validation_check operator=%s\n' "$EXPECTED_OPERATOR"
  exit 0
fi

cat <<PLAN
operator=$EXPECTED_OPERATOR
compose_project=$PROJECT
network_backend=netavark
test_root=$TEST_ROOT
gateway_health=http://127.0.0.1:$HEALTH_PORT
checks=control_internal,egress_default_route,service_dns,gateway_postgres,postgres_no_host_port,postgres_no_external_route,stack_restart,exact_cleanup
production_consumer_action=none
production_feishu_action=none
host_reboot_action=none
PLAN
[[ $mode == --plan ]] && exit 0

sudo -v
sudo test -f "$SOURCE_STACK_ENV" || fail PODMAN_NETAVARK_SOURCE_STACK_ENV_UNAVAILABLE
sudo test -f "$COMPOSE_FILE" || fail PODMAN_NETAVARK_COMPOSE_FILE_UNAVAILABLE
sudo test "$(sudo systemctl is-active ai-agent.service)" = active || fail PODMAN_NETAVARK_PRODUCTION_CONSUMER_NOT_ACTIVE
production_main_pid=$(sudo systemctl show ai-agent.service -p MainPID --value)
production_restarts=$(sudo systemctl show ai-agent.service -p NRestarts --value)

sudo install -d -o aiagent -g aiagent -m 0750 "$TEST_ROOT" "$POSTGRES_ROOT"
sudo cp "$SOURCE_STACK_ENV" "$STACK_ENV"
source_gateway_env=$(sudo sed -n 's/^GATEWAY_ENV_FILE=//p' "$SOURCE_STACK_ENV" | head -n 1)
sudo test -n "$source_gateway_env" || fail PODMAN_NETAVARK_GATEWAY_ENV_UNRESOLVED
sudo test -f "$source_gateway_env" || fail PODMAN_NETAVARK_GATEWAY_ENV_UNAVAILABLE
sudo cp "$source_gateway_env" "$GATEWAY_ENV"
if sudo grep -q '^DATABASE_HOST=' "$GATEWAY_ENV"; then
  sudo sed -i 's/^DATABASE_HOST=.*$/DATABASE_HOST=postgres/' "$GATEWAY_ENV"
else
  printf '%s\n' 'DATABASE_HOST=postgres' | sudo tee -a "$GATEWAY_ENV" >/dev/null
fi
sudo sed -i \
  -e "s|^COMPOSE_PROJECT_NAME=.*$|COMPOSE_PROJECT_NAME=$PROJECT|" \
  -e "s|^POSTGRES_DATA_ROOT=.*$|POSTGRES_DATA_ROOT=$POSTGRES_ROOT|" \
  -e "s|^GATEWAY_ENV_FILE=.*$|GATEWAY_ENV_FILE=$GATEWAY_ENV|" \
  -e "s|^GATEWAY_HEALTH_PORT=.*$|GATEWAY_HEALTH_PORT=$HEALTH_PORT|" \
  "$STACK_ENV"
sudo chown aiagent:aiagent "$STACK_ENV" "$GATEWAY_ENV"
sudo chmod 0640 "$STACK_ENV" "$GATEWAY_ENV"

if ! run_as_aiagent <<'AIAGENT'
set -Eeuo pipefail
PROJECT=codex-cc-connect-netavark
STACK_ENV=/lv_home/ai-agent/netavark-validation/stack.env
COMPOSE_FILE=/etc/agent-gateway/compose.yaml
CONTROL_NETWORK=${PROJECT}_control
EGRESS_NETWORK=${PROJECT}_egress

compose() { /usr/bin/docker compose --env-file "$STACK_ENV" -f "$COMPOSE_FILE" "$@"; }

wait_healthy() {
  local container_id=$1 attempt
  for attempt in $(seq 1 40); do
    if podman healthcheck run "$container_id" >/dev/null 2>&1; then return 0; fi
    sleep 3
  done
  return 1
}

container_routes() {
  local pid
  pid=$(podman inspect -f '{{.State.Pid}}' "$1")
  podman unshare nsenter -t "$pid" -n -- /usr/sbin/ip route
}

test "$(podman info --format '{{.Host.NetworkBackend}}')" = netavark
podman --version | grep -Eq 'podman version (4\.|[5-9]\.|[1-9][0-9]+\.)'
systemctl --user daemon-reload
systemctl --user restart podman.socket
test -x /usr/libexec/podman/aardvark-dns
test -x /usr/libexec/podman/netavark
/usr/libexec/podman/aardvark-dns --version >/dev/null 2>&1
/usr/libexec/podman/netavark --version >/dev/null
test "$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$STACK_ENV" | head -n 1)" = "$PROJECT"
test "$(sed -n 's/^POSTGRES_DATA_ROOT=//p' "$STACK_ENV" | head -n 1)" = /lv_home/ai-agent/netavark-validation/postgres
gateway_env=$(sed -n 's/^GATEWAY_ENV_FILE=//p' "$STACK_ENV" | head -n 1)
grep -Eq '^FEISHU_CONNECTION_ENABLED=false$' "$gateway_env"
grep -Eq '^DATABASE_HOST=postgres$' "$gateway_env"
podman unshare chown 999:999 /lv_home/ai-agent/netavark-validation/postgres

compose config -q
compose up -d
postgres_id=$(compose ps -q postgres)
gateway_id=$(compose ps -q agent-gateway)
test -n "$postgres_id"
test -n "$gateway_id"
wait_healthy "$postgres_id"
wait_healthy "$gateway_id"

test "$(podman network inspect -f '{{.Internal}}' "$CONTROL_NETWORK")" = true
test "$(podman network inspect -f '{{.Internal}}' "$EGRESS_NETWORK")" = false
podman network inspect "$CONTROL_NETWORK" | grep -Eq '"dns_enabled"[[:space:]]*:[[:space:]]*true|"DNSEnabled"[[:space:]]*:[[:space:]]*true'
podman network inspect "$EGRESS_NETWORK" | grep -Eq '"dns_enabled"[[:space:]]*:[[:space:]]*true|"DNSEnabled"[[:space:]]*:[[:space:]]*true'

gateway_networks=$(podman inspect -f '{{range $key, $value := .NetworkSettings.Networks}}{{$key}} {{end}}' "$gateway_id")
postgres_networks=$(podman inspect -f '{{range $key, $value := .NetworkSettings.Networks}}{{$key}} {{end}}' "$postgres_id")
grep -qw "$CONTROL_NETWORK" <<<"$gateway_networks"
grep -qw "$EGRESS_NETWORK" <<<"$gateway_networks"
test "$postgres_networks" = "$CONTROL_NETWORK "

podman exec "$gateway_id" node -e '
const dns = require("node:dns");
dns.lookup("postgres", (error, address) => {
  if (error || !address) process.exit(1);
  process.stdout.write("service_dns=ok\n");
});
'
curl --fail --silent --show-error http://127.0.0.1:18082/health/ready | grep -q '"database":"ok"'

gateway_routes=$(container_routes "$gateway_id")
postgres_routes=$(container_routes "$postgres_id")
test "$(grep -c '^default ' <<<"$gateway_routes")" -eq 1
test "$(grep -c '^default ' <<<"$postgres_routes")" -eq 0
test "$(podman port "$postgres_id" | wc -l)" -eq 0
printf 'gateway_default_route=%s\n' "$(grep '^default ' <<<"$gateway_routes")"
printf '%s\n' 'postgres_external_route=none'
printf '%s\n' 'postgres_host_port=none'

compose down --remove-orphans
test -z "$(compose ps -q)"
! podman network exists "$CONTROL_NETWORK"
! podman network exists "$EGRESS_NETWORK"

compose up -d
postgres_id=$(compose ps -q postgres)
gateway_id=$(compose ps -q agent-gateway)
wait_healthy "$postgres_id"
wait_healthy "$gateway_id"
curl --fail --silent --show-error http://127.0.0.1:18082/health/ready | grep -q '"database":"ok"'
printf '%s\n' 'PASS podman_netavark_stack_restart'

compose down --remove-orphans
test -z "$(compose ps -q)"
! podman network exists "$CONTROL_NETWORK"
! podman network exists "$EGRESS_NETWORK"
printf '%s\n' 'PASS podman_netavark_exact_cleanup'
AIAGENT
then
  printf 'PODMAN_NETAVARK_VALIDATION_FAILED preserved_test_root=%s\n' "$TEST_ROOT" >&2
  exit 1
fi

sudo test "$(sudo systemctl is-active ai-agent.service)" = active || fail PODMAN_NETAVARK_PRODUCTION_CONSUMER_STOPPED
[[ $(sudo systemctl show ai-agent.service -p MainPID --value) == "$production_main_pid" ]] || fail PODMAN_NETAVARK_PRODUCTION_CONSUMER_PID_CHANGED
[[ $(sudo systemctl show ai-agent.service -p NRestarts --value) == "$production_restarts" ]] || fail PODMAN_NETAVARK_PRODUCTION_CONSUMER_RESTARTED
sudo test "$TEST_ROOT" = /lv_home/ai-agent/netavark-validation
sudo rm -rf "$TEST_ROOT"

printf 'production_main_pid_unchanged=%s\n' "$production_main_pid"
printf 'production_restarts_unchanged=%s\n' "$production_restarts"
printf '%s\n' 'PASS podman_netavark_validation'
