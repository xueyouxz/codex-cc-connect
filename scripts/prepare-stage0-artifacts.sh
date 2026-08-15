#!/usr/bin/env bash
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
SCHOLARAIO_SOURCE=/home/aiagent/projects/scholaraio
SCHOLARAIO_TARGET=/lv_home/ai-agent/scholaraio
CODEX_PREFIX=/lv_home/ai-agent/codex-npm
BUILD_ROOT=/lv_home/ai-agent/build/agent-gateway
GATEWAY_IMAGE=localhost/agent-gateway:stage0-test
POSTGRES_IMAGE=docker.io/library/postgres:17
NODE_IMAGE=docker.io/library/node:22-bookworm-slim

usage() {
  printf 'usage: %s --check|--apply\n' "$0"
}

run_aiagent() {
  sudo -u aiagent env \
    HOME=/home/aiagent \
    XDG_RUNTIME_DIR=/run/user/1036 \
    DOCKER_HOST=unix:///run/user/1036/podman/podman.sock \
    sh -c 'cd /home/aiagent && exec "$@"' sh "$@"
}

print_status() {
  local name=$1
  shift
  if "$@" >/dev/null 2>&1; then
    printf '%s=present\n' "$name"
  else
    printf '%s=missing\n' "$name"
  fi
}

check() {
  printf '%s\n' '--- stage0 artifact check ---'
  printf 'scholaraio_source_commit='
  run_aiagent git -C "$SCHOLARAIO_SOURCE" rev-parse HEAD

  if run_aiagent test -d "$SCHOLARAIO_TARGET/.git"; then
    printf 'scholaraio_target_commit='
    run_aiagent git -C "$SCHOLARAIO_TARGET" rev-parse HEAD
  else
    printf '%s\n' 'scholaraio_target=missing'
  fi

  if run_aiagent test -x "$CODEX_PREFIX/bin/codex"; then
    printf 'shared_codex_version='
    run_aiagent env CODEX_HOME=/home/aiagent/.codex \
      "$CODEX_PREFIX/bin/codex" --version
  else
    printf '%s\n' 'shared_codex=missing-admin-managed-copy'
  fi

  print_status gateway_image run_aiagent podman image exists "$GATEWAY_IMAGE"
  print_status postgres_image run_aiagent podman image exists "$POSTGRES_IMAGE"
  print_status node_base_image run_aiagent podman image exists "$NODE_IMAGE"

  printf 'container_count='
  run_aiagent podman ps -aq | wc -l

  sudo systemctl is-active ai-agent.service
  sudo systemctl is-enabled ai-agent.service
  sudo systemctl show ai-agent.service -p NRestarts -p Result
}

apply() {
  sudo -v

  run_aiagent test -d "$SCHOLARAIO_SOURCE/.git"
  source_commit=$(run_aiagent git -C "$SCHOLARAIO_SOURCE" rev-parse HEAD)

  if ! run_aiagent test -d "$SCHOLARAIO_TARGET/.git"; then
    if run_aiagent find "$SCHOLARAIO_TARGET" -mindepth 1 \
      \( -type f -o -type l \) -print -quit | grep -q .; then
      printf '%s\n' 'BLOCKED: SCHOLARAIO_TARGET_NOT_EMPTY' >&2
      exit 1
    fi

    run_aiagent find "$SCHOLARAIO_TARGET" -mindepth 1 \
      -depth -type d -empty -delete
    run_aiagent git clone --no-hardlinks "$SCHOLARAIO_SOURCE" "$SCHOLARAIO_TARGET"
    run_aiagent git -C "$SCHOLARAIO_TARGET" checkout --detach "$source_commit"
    run_aiagent git -C "$SCHOLARAIO_TARGET" remote set-url origin \
      https://github.com/xueyouxz/scholaraio.git
  fi

  run_aiagent install -d -m 0750 \
    "$SCHOLARAIO_TARGET/data/libraries/papers" \
    "$SCHOLARAIO_TARGET/projects"

  sudo install -d -o aiagent -g aiagent -m 0750 "$BUILD_ROOT/stage0-probe"
  sudo install -o aiagent -g aiagent -m 0640 \
    "$ROOT/containers/stage0-probe.Containerfile" \
    "$BUILD_ROOT/stage0-probe.Containerfile"
  sudo install -o aiagent -g aiagent -m 0640 \
    "$ROOT/containers/stage0-probe/server.mjs" \
    "$BUILD_ROOT/stage0-probe/server.mjs"
  sudo install -o aiagent -g aiagent -m 0750 \
    "$ROOT/containers/stage0-probe/gateway-healthcheck" \
    "$BUILD_ROOT/stage0-probe/gateway-healthcheck"

  sudo install -o root -g aiagent -m 0640 \
    "$ROOT/deploy/compose.example.yaml" /etc/agent-gateway/compose.yaml
  sudo sed -i \
    's#^POSTGRES_IMAGE=.*#POSTGRES_IMAGE=docker.io/library/postgres:17#' \
    /etc/agent-gateway/stack-test.env

  if ! run_aiagent podman image exists "$POSTGRES_IMAGE"; then
    printf '%s\n' 'BLOCKED: PRELOAD_POSTGRES_IMAGE' >&2
    exit 1
  fi
  if ! run_aiagent podman image exists "$NODE_IMAGE"; then
    printf '%s\n' 'BLOCKED: PRELOAD_NODE_IMAGE' >&2
    exit 1
  fi

  run_aiagent podman build --pull=false \
    --build-arg "NODE_IMAGE=$NODE_IMAGE" \
    --file "$BUILD_ROOT/stage0-probe.Containerfile" \
    --tag "$GATEWAY_IMAGE" "$BUILD_ROOT"

  run_aiagent /usr/bin/docker compose \
    --env-file /etc/agent-gateway/stack-test.env \
    -f /etc/agent-gateway/compose.yaml config -q

  check
}

case ${1:-} in
  --check)
    sudo -v
    check
    ;;
  --apply)
    apply
    ;;
  *)
    usage >&2
    exit 2
    ;;
esac
