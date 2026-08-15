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

script_file=$(mktemp /tmp/diagnose-stage2-test-stack.XXXXXX)
trap 'rm -f "$script_file"' EXIT
chmod 0644 "$script_file"

cat >"$script_file" <<'AIAGENT'
#!/usr/bin/env bash
set -Eeuo pipefail

export HOME=/home/aiagent
export XDG_RUNTIME_DIR=/run/user/1036
export DOCKER_HOST=unix:///run/user/1036/podman/podman.sock

STACK_ENV=/etc/agent-gateway/stack-test.env
COMPOSE_FILE=/etc/agent-gateway/compose.yaml
OVERRIDE=/lv_home/ai-agent/build/stage2-podman34.override.yaml
IMAGE=localhost/agent-gateway:stage2-current
NETWORK=codex-cc-connect-test_control

compose() {
  /usr/bin/docker compose \
    --env-file "$STACK_ENV" \
    -f "$COMPOSE_FILE" \
    -f "$OVERRIDE" \
    "$@"
}

printf '%s\n' '--- compose status ---'
compose ps -a

printf '%s\n' '--- control network ---'
podman network inspect "$NETWORK" \
  --format 'name={{.Name}} driver={{.Driver}} internal={{.Internal}}'

printf '%s\n' '--- postgres container network ---'
POSTGRES_ID=$(compose ps -q postgres)
if [[ -z $POSTGRES_ID ]]; then
  printf '%s\n' 'postgres_container=missing'
  exit 1
fi
podman inspect "$POSTGRES_ID" \
  --format '{{range $name, $network := .NetworkSettings.Networks}}network={{$name}} ip={{$network.IPAddress}}{{println}}{{end}}'

printf '%s\n' '--- gateway config, password redacted ---'
grep -E '^(DATABASE_HOST|DATABASE_PORT|DATABASE_NAME|DATABASE_USER|DATABASE_PASSWORD|TEST_INGRESS_ENABLED)=' \
  /etc/agent-gateway/gateway-test.env |
  sed 's/^DATABASE_PASSWORD=.*/DATABASE_PASSWORD=<redacted>/'
grep -E '^(CODEX_PROVIDER_BRIDGE_ENABLED|CODEX_PROVIDER_ID|CODEX_PROVIDER_UPSTREAM_URL|CODEX_PROVIDER_BRIDGE_PORT)=' \
  /etc/agent-gateway/gateway-test.env

DATABASE_HOST=$(sed -n 's/^DATABASE_HOST=//p' /etc/agent-gateway/gateway-test.env | head -n 1)
DATABASE_PORT=$(sed -n 's/^DATABASE_PORT=//p' /etc/agent-gateway/gateway-test.env | head -n 1)
test -n "$DATABASE_HOST"
test -n "$DATABASE_PORT"

printf '%s\n' '--- TCP/DNS test from control network ---'
podman run --rm \
  --network "$NETWORK" \
  --env DATABASE_HOST="$DATABASE_HOST" \
  --env DATABASE_PORT="$DATABASE_PORT" \
  --entrypoint node \
  "$IMAGE" \
  -e '
const net = require("node:net");
const socket = net.createConnection({
  host: process.env.DATABASE_HOST,
  port: Number(process.env.DATABASE_PORT),
});
socket.setTimeout(3000);
socket.once("connect", () => {
  console.log(`postgres_tcp=ok address=${socket.remoteAddress}:${socket.remotePort}`);
  socket.destroy();
});
socket.once("timeout", () => {
  console.error("postgres_tcp=timeout");
  socket.destroy();
  process.exitCode = 2;
});
socket.once("error", (error) => {
  console.error(`postgres_tcp=${error.code ?? error.name}`);
  process.exitCode = 3;
});
'
AIAGENT

(
  cd /tmp
  sudo -n -u aiagent /bin/bash -c \
    'exec /bin/bash "$1"' \
    bash "$script_file"
)
