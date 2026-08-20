#!/usr/bin/env bash

platform_sha256_available() {
  command -v sha256sum >/dev/null 2>&1 || command -v shasum >/dev/null 2>&1
}

platform_file_mode() {
  local target=$1
  local mode

  if mode=$(stat -c '%a' "$target" 2>/dev/null); then
    printf '%s\n' "$mode"
    return 0
  fi
  if mode=$(stat -f '%Lp' "$target" 2>/dev/null); then
    printf '%s\n' "$mode"
    return 0
  fi
  return 1
}

platform_file_owner_group() {
  local target=$1
  local owner_group

  if owner_group=$(stat -c '%U:%G' "$target" 2>/dev/null); then
    printf '%s\n' "$owner_group"
    return 0
  fi
  if owner_group=$(stat -f '%Su:%Sg' "$target" 2>/dev/null); then
    printf '%s\n' "$owner_group"
    return 0
  fi
  return 1
}

platform_sha256() {
  local target=$1

  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$target" | awk '{print $1}'
    return 0
  fi
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$target" | awk '{print $1}'
    return 0
  fi
  return 1
}

platform_iso_timestamp() {
  date -u '+%Y-%m-%dT%H:%M:%SZ'
}

platform_compact_timestamp() {
  date -u '+%Y%m%dT%H%M%SZ'
}

platform_runtime_dir() {
  printf '%s\n' "${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
}

platform_podman_socket() {
  printf 'unix://%s/podman/podman.sock\n' "${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
}

platform_sha256_manifest_check() {
  local manifest=$1
  local root=${2:-.}
  local expected file actual

  [[ -f $manifest ]] || return 1
  while IFS= read -r line || [[ -n $line ]]; do
    [[ -z $line ]] && continue
    expected=${line%%  *}
    file=${line#*  }
    [[ $expected =~ ^[[:xdigit:]]{64}$ && $file != "$line" ]] || return 1
    actual=$(platform_sha256 "$root/$file") || return 1
    [[ $actual == "$expected" ]] || return 1
  done <"$manifest"
}
