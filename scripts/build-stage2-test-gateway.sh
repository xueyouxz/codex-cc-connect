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

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
bash "$ROOT/scripts/prepare-gateway-node-dependencies.sh" --check >/dev/null
BUILD_ROOT=/lv_home/ai-agent/build/agent-gateway-stage2-current
STACK_ENV=/etc/agent-gateway/stack-test.env
IMAGE=localhost/agent-gateway:stage2-current
archive=$(mktemp /tmp/agent-gateway-stage2.XXXXXX.tar)
stack_temp=$(mktemp)
trap 'rm -f "$archive" "$stack_temp"' EXIT

tar -C "$ROOT" -cf "$archive" \
  package.json \
  package-lock.json \
  node_modules \
  src/agent_gateway \
  tests/acceptance \
  tests/integration \
  containers/gateway-test.Containerfile \
  containers/gateway/gateway-healthcheck \
  scripts/validate-stage1-contracts.sh
chmod 0644 "$archive"

(
cd /tmp
sudo -n -u aiagent /bin/bash -c '
set -Eeuo pipefail
export HOME=/home/aiagent
export XDG_RUNTIME_DIR=/run/user/1036
export DOCKER_HOST=unix:///run/user/1036/podman/podman.sock
build_root=$1
archive=$2
image=$3
case "$build_root" in
  /lv_home/ai-agent/build/agent-gateway-stage2-current) ;;
  *) exit 2 ;;
esac
rm -rf -- "$build_root"
mkdir -p "$build_root"
tar -C "$build_root" -xf "$archive"
podman build \
  --pull=false \
  --file "$build_root/containers/gateway-test.Containerfile" \
  --tag "$image" \
  "$build_root"
podman image exists "$image"
' bash "$BUILD_ROOT" "$archive" "$IMAGE"
)

sudo -n awk -v image="$IMAGE" '
BEGIN { replaced = 0 }
/^GATEWAY_IMAGE=/ {
  print "GATEWAY_IMAGE=" image
  replaced = 1
  next
}
{ print }
END {
  if (!replaced) print "GATEWAY_IMAGE=" image
}
' "$STACK_ENV" >"$stack_temp"

sudo -n install \
  --owner=root \
  --group=aiagent \
  --mode=0640 \
  "$stack_temp" \
  "$STACK_ENV"

printf 'PASS stage2_gateway_image_built\n'
