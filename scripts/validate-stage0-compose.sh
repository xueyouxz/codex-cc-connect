#!/usr/bin/env bash
set -euo pipefail

STACK_ENV=/etc/agent-gateway/stack-test.env
COMPOSE_FILE=/etc/agent-gateway/compose.yaml
EXPECTED_PROJECT=codex-cc-connect-test
EXPECTED_USER=aiagent
EXPECTED_UID=1036
PODMAN_SOCKET=/run/user/$EXPECTED_UID/podman/podman.sock
export HOME=/home/aiagent
export XDG_RUNTIME_DIR=/run/user/$EXPECTED_UID
export DOCKER_HOST=unix://$PODMAN_SOCKET

TEST_USER_ID=stage0-user
TEST_PROJECT_ID=stage0-empty-project
TEST_PROJECT_HOST=/lv_home/ai-agent/scholaraio/projects/$TEST_USER_ID/$TEST_PROJECT_ID
TEST_PROJECT_CONTAINER=/srv/scholaraio/projects/$TEST_USER_ID/$TEST_PROJECT_ID
MARKER_NAME=codex-stage0-write.txt
CONTROL_NETWORK=${EXPECTED_PROJECT}_control
EGRESS_NETWORK=${EXPECTED_PROJECT}_egress
DIAGNOSTIC_NETWORK=codex-cc-connect-stage0-internal-diagnostic
COMPOSE_OVERRIDE=/tmp/codex-cc-connect-stage0-compose.override.yaml
CNI_CONFIG_ROOT=$HOME/.config/cni/net.d
DIAGNOSTIC_CONFIG=$CNI_CONFIG_ROOT/$DIAGNOSTIC_NETWORK.conflist
COMPOSE=(/usr/bin/docker compose --env-file "$STACK_ENV" -f "$COMPOSE_FILE" -f "$COMPOSE_OVERRIDE")

usage() {
  printf 'usage: %s --dry-run|--diagnose-network|--run\n' "$0"
}

dry_run() {
  cat <<'EOF'
TASK=0.6
MODE=dry-run
RUN_AS=aiagent
CONTAINER_ENDPOINT=unix:///run/user/1036/podman/podman.sock
COMPOSE_PROJECT=codex-cc-connect-test
CONFIG_CHECK=verify readable restricted files; reject placeholders
FEISHU_CHECK=require FEISHU_CONNECTION_ENABLED=false; reject App ID/Secret keys
PRECONDITION=reject existing containers/networks/project; remove only stale exact test conflists
NETWORK_COMPAT=precreate exact Podman CNI networks; Compose uses them as external
CNI_COMPAT=normalize only the two test conflists from 1.0.0 to 0.4.0
START=compose up -d for agent-gateway and postgres only
HEALTH=wait for both container healthchecks; probe 127.0.0.1 health port
NETWORK=verify internal control network; postgres has no published port
MOUNTS=verify Codex and papers read-only; Codex Home, data, projects read-write
LIMITS=verify gateway mem_limit and pids_limit from stack-test.env
CODEX=run /opt/codex/bin/codex 0.146.0 in the empty test project
WRITE=Codex creates codex-stage0-write.txt with fixed test content
RESTART=compose stop then start; healthchecks must recover
ROLLBACK=trap always runs compose down --remove-orphans; production service untouched
SECRETS=no env values, provider output, Codex transcript, or raw inspect output printed
EOF
}

read_env_value() {
  local key=$1
  awk -F= -v key="$key" '$1 == key {sub(/^[^=]*=/, ""); print; found=1} END {exit !found}' "$STACK_ENV"
}

read_toml_string() {
  local key=$1
  local path=$2
  sed -n -E "s/^[[:space:]]*$key[[:space:]]*=[[:space:]]*\"([^\"]*)\"[[:space:]]*$/\\1/p" "$path" \
    | head -n 1
}

validate_codex_provider_config() {
  local codex_config=$1
  local provider_env=$2
  local model_provider model base_url env_key wire_api

  [[ -r $codex_config && -r $provider_env ]] || {
    printf '%s\n' 'BLOCKED: CODEX_PROVIDER_CONFIG_NOT_READABLE' >&2
    return 1
  }
  if grep -Eq 'replace-me|<REDACTED>|请填写' "$codex_config" "$provider_env"; then
    printf '%s\n' 'BLOCKED: CODEX_PROVIDER_PLACEHOLDER' >&2
    return 1
  fi

  model_provider=$(read_toml_string model_provider "$codex_config")
  model=$(read_toml_string model "$codex_config")
  base_url=$(read_toml_string base_url "$codex_config")
  env_key=$(read_toml_string env_key "$codex_config")
  wire_api=$(read_toml_string wire_api "$codex_config")

  [[ $model_provider == zjutvis ]] || {
    printf '%s\n' 'BLOCKED: CODEX_MODEL_PROVIDER_MISMATCH' >&2
    return 1
  }
  [[ -n $model ]] || {
    printf '%s\n' 'BLOCKED: CODEX_MODEL_EMPTY' >&2
    return 1
  }
  [[ $base_url =~ ^https?://[^[:space:]]+$ ]] || {
    printf '%s\n' 'BLOCKED: CODEX_PROVIDER_BASE_URL_INVALID' >&2
    return 1
  }
  [[ $env_key == ZJUTVIS_API_KEY ]] || {
    printf '%s\n' 'BLOCKED: CODEX_PROVIDER_ENV_KEY_MISMATCH' >&2
    return 1
  }
  [[ $wire_api == responses ]] || {
    printf '%s\n' 'BLOCKED: CODEX_PROVIDER_WIRE_API_MISMATCH' >&2
    return 1
  }
  awk -F= '
    $1 == "ZJUTVIS_API_KEY" && length(substr($0, index($0, "=") + 1)) > 0 {found=1}
    END {exit !found}
  ' "$provider_env" || {
    printf '%s\n' 'BLOCKED: CODEX_PROVIDER_KEY_EMPTY' >&2
    return 1
  }
  printf '%s\n' 'PASS restricted Codex provider config'
}

compose() {
  "${COMPOSE[@]}" "$@"
}

project_container_ids() {
  podman ps -aq --filter "label=com.docker.compose.project=$EXPECTED_PROJECT"
}

normalize_cni_version() {
  local network_name=$1
  local config_path=$CNI_CONFIG_ROOT/$network_name.conflist
  python3 - "$config_path" "$network_name" <<'PY'
import json
import os
import sys

config_path, expected_name = sys.argv[1:]
with open(config_path, encoding="utf-8") as config_file:
    config = json.load(config_file)
if config.get("name") != expected_name:
    raise SystemExit("FAIL unexpected CNI network config")
if config.get("cniVersion") == "1.0.0":
    config["cniVersion"] = "0.4.0"
temporary_path = config_path + ".stage0.tmp"
with open(temporary_path, "w", encoding="utf-8") as config_file:
    json.dump(config, config_file, indent=2)
    config_file.write("\n")
os.replace(temporary_path, config_path)
PY
}

remove_test_cni_configs() {
  rm -f \
    "$CNI_CONFIG_ROOT/$CONTROL_NETWORK.conflist" \
    "$CNI_CONFIG_ROOT/$EGRESS_NETWORK.conflist"
}

diagnose_network() {
  [[ $(id -un) == "$EXPECTED_USER" && $(id -u) == "$EXPECTED_UID" ]] || {
    printf '%s\n' 'BLOCKED: RUN_AS_AIAGENT' >&2
    exit 1
  }
  [[ -S $PODMAN_SOCKET && -r $PODMAN_SOCKET && -w $PODMAN_SOCKET ]] || {
    printf '%s\n' 'BLOCKED: ROOTLESS_PODMAN_SOCKET_UNAVAILABLE' >&2
    exit 1
  }

  cleanup_diagnostic() {
    local exit_code=$?
    trap - EXIT INT TERM
    podman network rm "$DIAGNOSTIC_NETWORK" >/dev/null 2>&1 || true
    rm -f "$DIAGNOSTIC_CONFIG"
    exit "$exit_code"
  }
  trap cleanup_diagnostic EXIT INT TERM

  podman network rm "$DIAGNOSTIC_NETWORK" >/dev/null 2>&1 || true
  rm -f "$DIAGNOSTIC_CONFIG"
  podman network create --internal "$DIAGNOSTIC_NETWORK" >/dev/null
  normalize_cni_version "$DIAGNOSTIC_NETWORK"

  python3 - "$DIAGNOSTIC_CONFIG" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as config_file:
    config = json.load(config_file)

plugin_types = [plugin.get("type") for plugin in config.get("plugins", [])]
routes = []
for plugin in config.get("plugins", []):
    routes.extend(plugin.get("ipam", {}).get("routes", []))

has_default_route = any(
    route.get("dst") in {"0.0.0.0/0", "::/0"}
    for route in routes
)
print("cni_version=" + config.get("cniVersion", "missing"))
print("plugin_types=" + ",".join(str(value) for value in plugin_types))
print("has_default_route=" + str(has_default_route).lower())
print("has_dnsname=" + str("dnsname" in plugin_types).lower())
PY

  podman network inspect "$DIAGNOSTIC_NETWORK" >/dev/null
  printf '%s\n' 'PASS diagnostic network inspect'
}

wait_healthy() {
  local container_id=$1
  local service=$2
  local attempt running
  for attempt in $(seq 1 60); do
    if podman healthcheck run "$container_id" >/dev/null 2>&1; then
      printf 'PASS healthcheck %s\n' "$service"
      return 0
    fi
    running=$(podman inspect --format '{{.State.Running}}' "$container_id")
    if [[ $running != true ]]; then
      printf 'FAIL container stopped %s\n' "$service" >&2
      return 1
    fi
    sleep 2
  done
  printf 'FAIL healthcheck timeout %s\n' "$service" >&2
  return 1
}

cleanup() {
  local exit_code=$?
  local container_ids
  trap - EXIT INT TERM
  compose down --remove-orphans >/dev/null 2>&1 || true
  container_ids=$(project_container_ids)
  if [[ -n $container_ids ]]; then
    podman rm -f $container_ids >/dev/null 2>&1 || true
  fi
  podman network rm "$CONTROL_NETWORK" "$EGRESS_NETWORK" >/dev/null 2>&1 || true
  remove_test_cni_configs
  rm -f "$COMPOSE_OVERRIDE"
  rm -f "$TEST_PROJECT_HOST/$MARKER_NAME" 2>/dev/null || true
  rmdir "$TEST_PROJECT_HOST" 2>/dev/null || true
  rmdir "$(dirname "$TEST_PROJECT_HOST")" 2>/dev/null || true
  exit "$exit_code"
}

run_validation() {
  [[ $(id -un) == "$EXPECTED_USER" ]] || {
    printf '%s\n' 'BLOCKED: RUN_AS_AIAGENT' >&2
    exit 1
  }
  umask 077

  [[ $(id -u) == "$EXPECTED_UID" && -S $PODMAN_SOCKET && -r $PODMAN_SOCKET && -w $PODMAN_SOCKET ]] || {
    printf '%s\n' 'BLOCKED: ROOTLESS_PODMAN_SOCKET_UNAVAILABLE' >&2
    exit 1
  }

  [[ -r $STACK_ENV && -r $COMPOSE_FILE ]] || {
    printf '%s\n' 'BLOCKED: RESTRICTED_CONFIG_NOT_READABLE' >&2
    exit 1
  }

  local project gateway_env provider_env codex_config gateway_image postgres_image health_port memory_limit pids_limit
  project=$(read_env_value COMPOSE_PROJECT_NAME)
  gateway_env=$(read_env_value GATEWAY_ENV_FILE)
  provider_env=$(read_env_value PROVIDER_ENV_FILE)
  codex_config=$(read_env_value CODEX_CONFIG_FILE)
  gateway_image=$(read_env_value GATEWAY_IMAGE)
  postgres_image=$(read_env_value POSTGRES_IMAGE)
  health_port=$(read_env_value GATEWAY_HEALTH_PORT)
  memory_limit=$(read_env_value GATEWAY_MEMORY_LIMIT)
  pids_limit=$(read_env_value GATEWAY_PIDS_LIMIT)

  [[ $project == "$EXPECTED_PROJECT" ]] || {
    printf '%s\n' 'BLOCKED: WRONG_COMPOSE_PROJECT' >&2
    exit 1
  }
  [[ $gateway_image == localhost/agent-gateway:stage0-test ]] || {
    printf '%s\n' 'BLOCKED: WRONG_GATEWAY_IMAGE' >&2
    exit 1
  }
  [[ $postgres_image == docker.io/library/postgres:17 ]] || {
    printf '%s\n' 'BLOCKED: WRONG_POSTGRES_IMAGE' >&2
    exit 1
  }
  [[ -r $gateway_env ]] || {
    printf '%s\n' 'BLOCKED: GATEWAY_CONFIG_NOT_READABLE' >&2
    exit 1
  }
  grep -qx 'FEISHU_CONNECTION_ENABLED=false' "$gateway_env" || {
    printf '%s\n' 'BLOCKED: FEISHU_CONNECTION_NOT_DISABLED' >&2
    exit 1
  }
  if awk -F= '$1 ~ /^FEISHU_(APP_ID|APP_SECRET)$/ {found=1} END {exit !found}' "$gateway_env"; then
    printf '%s\n' 'BLOCKED: FEISHU_CREDENTIAL_KEY_PRESENT' >&2
    exit 1
  fi
  if grep -Eq '(^|=)(replace-me|<REDACTED>|请填写)' "$STACK_ENV"; then
    printf '%s\n' 'BLOCKED: STACK_ENV_PLACEHOLDER' >&2
    exit 1
  fi
  validate_codex_provider_config "$codex_config" "$provider_env"
  if [[ -n $(project_container_ids) ]]; then
    printf '%s\n' 'BLOCKED: TEST_PROJECT_CONTAINERS_EXIST' >&2
    exit 1
  fi
  if podman network exists "$CONTROL_NETWORK" || podman network exists "$EGRESS_NETWORK"; then
    printf '%s\n' 'BLOCKED: TEST_PROJECT_NETWORK_EXISTS' >&2
    exit 1
  fi
  remove_test_cni_configs
  if [[ -e $TEST_PROJECT_HOST ]]; then
    printf '%s\n' 'BLOCKED: TEST_PROJECT_ALREADY_EXISTS' >&2
    exit 1
  fi

  trap cleanup EXIT INT TERM
  cat >"$COMPOSE_OVERRIDE" <<EOF
networks:
  control:
    external: true
    name: $CONTROL_NETWORK
  egress:
    external: true
    name: $EGRESS_NETWORK
EOF
  compose config -q
  install -d -m 0750 "$TEST_PROJECT_HOST"
  podman network create --internal "$CONTROL_NETWORK" >/dev/null
  podman network create "$EGRESS_NETWORK" >/dev/null
  normalize_cni_version "$CONTROL_NETWORK"
  normalize_cni_version "$EGRESS_NETWORK"
  podman network inspect "$CONTROL_NETWORK" "$EGRESS_NETWORK" >/dev/null

  printf '%s\n' 'PASS preflight'
  compose up -d

  local gateway_id postgres_id
  gateway_id=$(compose ps -q agent-gateway)
  postgres_id=$(compose ps -q postgres)
  [[ -n $gateway_id && -n $postgres_id ]] || {
    printf '%s\n' 'FAIL compose container discovery' >&2
    exit 1
  }
  wait_healthy "$postgres_id" postgres
  wait_healthy "$gateway_id" agent-gateway
  curl --fail --silent --show-error "http://127.0.0.1:$health_port/healthz" >/dev/null
  printf '%s\n' 'PASS loopback health port'

  python3 - \
    "$gateway_id" \
    "$postgres_id" \
    "$health_port" \
    "$memory_limit" \
    "$pids_limit" \
    "$CNI_CONFIG_ROOT/$CONTROL_NETWORK.conflist" \
    "$CNI_CONFIG_ROOT/$EGRESS_NETWORK.conflist" <<'PY'
import json
import subprocess
import sys


def inspect(kind: str, object_id: str) -> dict:
    output = subprocess.check_output(
        ["podman", kind, "inspect", object_id],
        text=True,
    )
    return json.loads(output)[0]


(
    gateway_id,
    postgres_id,
    health_port,
    memory_limit,
    pids_limit,
    control_config_path,
    egress_config_path,
) = sys.argv[1:]
gateway = inspect("container", gateway_id)
postgres = inspect("container", postgres_id)

units = {"k": 1024, "m": 1024**2, "g": 1024**3}
memory_bytes = int(memory_limit[:-1]) * units[memory_limit[-1].lower()]
host_config = gateway["HostConfig"]
if host_config.get("Memory") != memory_bytes:
    raise SystemExit("FAIL gateway mem_limit")
if host_config.get("PidsLimit") != int(pids_limit):
    raise SystemExit("FAIL gateway pids_limit")

mounts = {mount["Destination"]: mount.get("RW") for mount in gateway["Mounts"]}
expected_mounts = {
    "/opt/codex": False,
    "/data/codex-home": True,
    "/data/codex-home/config.toml": False,
    "/srv/scholaraio": False,
    "/srv/scholaraio/data": True,
    "/srv/scholaraio/data/libraries/papers": False,
    "/srv/scholaraio/projects": True,
    "/etc/agent-gateway/scholaraio.yaml": False,
}
for destination, writable in expected_mounts.items():
    if mounts.get(destination) is not writable:
        raise SystemExit(f"FAIL mount mode {destination}")

gateway_networks = set(gateway["NetworkSettings"]["Networks"])
postgres_networks = set(postgres["NetworkSettings"]["Networks"])
control_networks = {name for name in gateway_networks if name.endswith("_control")}
egress_networks = {name for name in gateway_networks if name.endswith("_egress")}
if len(control_networks) != 1 or len(egress_networks) != 1:
    raise SystemExit("FAIL gateway networks")
if postgres_networks != control_networks:
    raise SystemExit("FAIL postgres network isolation")

ports = gateway["NetworkSettings"].get("Ports") or {}
bindings = ports.get("8080/tcp") or []
if not any(
    binding.get("HostIp") == "127.0.0.1"
    and binding.get("HostPort") == health_port
    for binding in bindings
):
    raise SystemExit("FAIL gateway loopback binding")
postgres_ports = postgres["NetworkSettings"].get("Ports") or {}
if any(postgres_ports.values()):
    raise SystemExit("FAIL postgres published port")

with open(control_config_path, encoding="utf-8") as config_file:
    control_config = json.load(config_file)
with open(egress_config_path, encoding="utf-8") as config_file:
    egress_config = json.load(config_file)
control_plugins = {
    plugin.get("type") for plugin in control_config.get("plugins", [])
}
egress_plugins = {
    plugin.get("type") for plugin in egress_config.get("plugins", [])
}
if "dnsname" in control_plugins:
    raise SystemExit("FAIL internal control network has dnsname")
if "dnsname" not in egress_plugins:
    raise SystemExit("FAIL egress network missing dnsname")

print("PASS network, mounts, mem_limit, pids_limit")
PY

  local codex_version
  codex_version=$(compose exec -T agent-gateway /opt/codex/bin/codex --version)
  [[ $codex_version == 'codex-cli 0.146.0' ]] || {
    printf '%s\n' 'FAIL shared Codex version' >&2
    exit 1
  }
  printf '%s\n' 'PASS shared Codex 0.146.0'

  compose exec -T --workdir "$TEST_PROJECT_CONTAINER" agent-gateway sh -lc '
    set -eu
    test -r /data/codex-home/config.toml
    : > .stage0-direct-write
    rm -f .stage0-direct-write
    : > /data/codex-home/.stage0-direct-write
    rm -f /data/codex-home/.stage0-direct-write
    if sh -c ": > /opt/codex/.stage0-unexpected-write" 2>/dev/null; then
      rm -f /opt/codex/.stage0-unexpected-write
      exit 1
    fi
    if sh -c ": > /srv/scholaraio/data/libraries/papers/.stage0-unexpected-write" 2>/dev/null; then
      rm -f /srv/scholaraio/data/libraries/papers/.stage0-unexpected-write
      exit 1
    fi
  '
  printf '%s\n' 'PASS runtime mount access'

  local codex_exit codex_error_category codex_error_detail
  set +e
  compose exec -T --workdir "$TEST_PROJECT_CONTAINER" agent-gateway \
    sh -lc 'CODEX_HOME=/data/codex-home timeout 180 /opt/codex/bin/codex exec --skip-git-repo-check --sandbox workspace-write --color never "Create exactly one file named codex-stage0-write.txt in the current directory. Its complete content must be: stage0-codex-write-ok" >/tmp/stage0-codex-exec.log 2>&1'
  codex_exit=$?
  set -e
  if [[ $codex_exit -ne 0 ]]; then
    codex_error_category=$(compose exec -T agent-gateway sh -lc '
      log=/tmp/stage0-codex-exec.log
      if grep -Eqi "unexpected argument|unknown option|Usage:" "$log"; then
        echo cli-arguments
      elif grep -Eqi "401|unauthorized|authentication|api.?key" "$log"; then
        echo authentication
      elif grep -Eqi "429|rate.?limit|quota" "$log"; then
        echo rate-limit
      elif grep -Eqi "timed out|timeout" "$log"; then
        echo timeout
      elif grep -Eqi "dns|resolve|connection|certificate|network" "$log"; then
        echo network
      elif grep -Eqi "landlock|seccomp|failed to apply sandbox|sandbox.*not supported" "$log"; then
        echo sandbox-runtime
      elif grep -Eqi "read-only file system" "$log"; then
        echo readonly-filesystem
      elif grep -Eqi "permission denied" "$log"; then
        echo filesystem-permission
      elif grep -Eqi "failed to (load|parse).*config|toml.*(parse|error)|configuration.*invalid" "$log"; then
        echo config-parse
      elif grep -Eqi "environment variable.*(not set|missing)|missing.*api.?key|ZJUTVIS_API_KEY.*(not set|missing)" "$log"; then
        echo provider-env-missing
      elif grep -Eqi "base.?url|invalid url|relative URL" "$log"; then
        echo provider-base-url
      elif grep -Eqi "wire.?api|responses endpoint|chat completions endpoint" "$log"; then
        echo provider-wire-api
      elif grep -Eqi "model_not_found|model.*(not found|does not exist|unsupported|invalid)" "$log"; then
        echo model-invalid
      elif grep -Eqi "provider.*(not found|unknown|invalid)" "$log"; then
        echo provider-invalid
      elif grep -Eqi "provider|model|config" "$log"; then
        echo provider-or-config
      else
        echo unknown
      fi
    ')
    codex_error_detail=$(compose exec -T agent-gateway sh -lc '
      grep -Ei "error|fail|invalid|provider|model|config" /tmp/stage0-codex-exec.log \
        | head -n 3 \
        | sed -E \
          -e "s#https?://[^ ]+#<url>#g" \
          -e "s#(/[A-Za-z0-9._-]+)+#<path>#g" \
          -e "s/[A-Za-z0-9_=-]{24,}/<token>/g" \
          -e "s/\"[^\"]*\"/\"<value>\"/g" \
          -e "s/(model|provider)([=: ]+)[^ ,;]+/\1\2<value>/Ig" \
        | tr "\n" "|"
    ')
    compose exec -T agent-gateway rm -f /tmp/stage0-codex-exec.log
    printf 'FAIL Codex exec category=%s exit=%s\n' "$codex_error_category" "$codex_exit" >&2
    printf 'DETAIL Codex exec %s\n' "${codex_error_detail:-no-matching-error-line}" >&2
    exit 1
  fi
  compose exec -T agent-gateway rm -f /tmp/stage0-codex-exec.log
  [[ $(find "$TEST_PROJECT_HOST" -mindepth 1 -maxdepth 1 | wc -l) -eq 1 ]] || {
    printf '%s\n' 'FAIL Codex created unexpected project files' >&2
    exit 1
  }
  [[ $(cat "$TEST_PROJECT_HOST/$MARKER_NAME") == stage0-codex-write-ok ]] || {
    printf '%s\n' 'FAIL Codex project write' >&2
    exit 1
  }
  printf '%s\n' 'PASS Codex project write'

  compose stop
  python3 - "$gateway_id" "$postgres_id" <<'PY'
import json
import subprocess
import sys

for container_id in sys.argv[1:]:
    output = subprocess.check_output(
        ["podman", "container", "inspect", container_id],
        text=True,
    )
    if json.loads(output)[0]["State"]["Running"]:
        raise SystemExit("FAIL compose stop")
print("PASS compose stop")
PY

  compose start
  wait_healthy "$postgres_id" postgres-restarted
  wait_healthy "$gateway_id" agent-gateway-restarted
  curl --fail --silent --show-error "http://127.0.0.1:$health_port/healthz" >/dev/null
  printf '%s\n' 'PASS compose restart'

  compose down --remove-orphans
  podman network rm "$CONTROL_NETWORK" "$EGRESS_NETWORK" >/dev/null
  [[ -z $(project_container_ids) ]] || {
    printf '%s\n' 'FAIL compose down cleanup' >&2
    exit 1
  }
  if podman network exists "$CONTROL_NETWORK" || podman network exists "$EGRESS_NETWORK"; then
    printf '%s\n' 'FAIL network cleanup' >&2
    exit 1
  fi
  printf '%s\n' 'PASS compose down'
}

case ${1:-} in
  --dry-run)
    dry_run
    ;;
  --diagnose-network)
    diagnose_network
    ;;
  --run)
    run_validation
    ;;
  *)
    usage >&2
    exit 2
    ;;
esac
